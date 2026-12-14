// PatchMaster's tree format, read and written (FileFormat.txt in HEKA's notes).
//
//   magic "Tree" (or "eerT" when written by the other byte order), int32 levels,
//   int32 size per level, then records depth-first, each followed by an int32
//   child count. Record sizes MUST come from the file: older and newer
//   PatchMaster versions write shorter or longer records than the notes list.
//
// heka.ts reads the pulsed tree with this; hekaRecover.ts also writes trees, to add a series that a crash left out.

export interface TreeNode {
  level: number;
  /** The record's bytes, exactly as long as the file says that level is. */
  bytes: Uint8Array;
  children: TreeNode[];
}

export interface Tree {
  root: TreeNode;
  littleEndian: boolean;
  /** Record size per level, as the file gives it. */
  sizes: number[];
}

const TREE_MAGIC = 0x54726565; // "Tree" read as a big-endian int32

export function parseTree(buf: Uint8Array): Tree {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let littleEndian: boolean;
  if (view.getUint32(0, true) === TREE_MAGIC) littleEndian = true;
  else if (view.getUint32(0, false) === TREE_MAGIC) littleEndian = false;
  else throw new Error('Tree does not start with "Tree"');

  const levels = view.getInt32(4, littleEndian);
  if (levels <= 0 || levels > 16) throw new Error(`Implausible tree depth ${levels}`);
  const sizes: number[] = [];
  for (let i = 0; i < levels; i++) sizes.push(view.getInt32(8 + 4 * i, littleEndian));

  let pos = 8 + 4 * levels;
  const readNode = (level: number): TreeNode => {
    const size = sizes[level];
    if (pos + size + 4 > buf.byteLength) throw new Error("Tree runs past the end of its item");
    const bytes = buf.subarray(pos, pos + size);
    pos += size;
    const nChildren = view.getInt32(pos, littleEndian);
    pos += 4;
    const children: TreeNode[] = [];
    if (level + 1 < levels) {
      for (let i = 0; i < nChildren; i++) children.push(readNode(level + 1));
    }
    return { level, bytes, children };
  };
  return { root: readNode(0), littleEndian, sizes };
}

/** The tree as PatchMaster writes it: the inverse of parseTree. */
export function serializeTree(tree: Tree): Uint8Array {
  const { sizes, littleEndian: le } = tree;
  let total = 8 + 4 * sizes.length;
  const count = (n: TreeNode) => {
    total += sizes[n.level] + 4;
    n.children.forEach(count);
  };
  count(tree.root);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, TREE_MAGIC, le); // "eerT" on disk when little-endian, as parseTree expects
  view.setInt32(4, sizes.length, le);
  sizes.forEach((s, i) => view.setInt32(8 + 4 * i, s, le));
  let pos = 8 + 4 * sizes.length;
  const write = (n: TreeNode) => {
    if (n.bytes.byteLength !== sizes[n.level]) throw new Error(`record at level ${n.level} is ${n.bytes.byteLength} bytes, not ${sizes[n.level]}`);
    out.set(n.bytes, pos);
    pos += n.bytes.byteLength;
    view.setInt32(pos, n.children.length, le);
    pos += 4;
    n.children.forEach(write);
  };
  write(tree.root);
  return out;
}

/** A deep copy whose record bytes can be changed without touching the original. */
export function cloneNode(n: TreeNode): TreeNode {
  return { level: n.level, bytes: n.bytes.slice(), children: n.children.map(cloneNode) };
}
