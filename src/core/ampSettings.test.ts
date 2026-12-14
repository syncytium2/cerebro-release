import { describe, expect, it } from "vitest";
import { ampFields, ampSummary, storedBridgeMOhm, type AmpSetting } from "./ampSettings.ts";

const sw = (values: AmpSetting["values"], i = 0): AmpSetting => ({ series: `s${i}`, sweepNumber: i, values });

describe("the amplifier's stored settings, for review", () => {
  it("SI values are read in MΩ, pF and pA (as DANDI 001261 stores them)", () => {
    const s = ampSummary([0, 1].map((i) => sw({ bridge_balance: 2e7, capacitance_compensation: 1e-12, bias_current: 1e-11 }, i)))!;
    expect(s.lines).toEqual([
      "bridge balance: 2.000e+7 as stored (ohms) = 20 MΩ, on all 2 sweeps",
      "capacitance compensation: 1.000e-12 as stored (farads) = 1 pF, on all 2 sweeps",
      "bias current: 1.000e-11 as stored (amperes) = 10 pA, on all 2 sweeps",
    ]);
    expect(storedBridgeMOhm(s)).toEqual({ value: 20, basis: "as stored, ohms" });
  });

  it("values that cannot be in the labelled unit are said to look like another, never corrected (DANDI 001893)", () => {
    const s = ampSummary([sw({ bridge_balance: 12.27, capacitance_compensation: 0.2, bias_current: -89.4 }, 0), sw({ bridge_balance: 12.27, capacitance_compensation: 0.2, bias_current: -83.3 }, 1)])!;
    expect(s.lines[0]).toBe("bridge balance: 12.27 as stored (ohms): cannot be ohms; it looks like MΩ stored under ohms, on all 2 sweeps");
    expect(s.lines[1]).toContain("looks like pF stored under farads");
    expect(s.lines[2]).toBe("bias current: -89.4 to -83.3 as stored (amperes): cannot be amperes; it looks like pA stored under amperes, 2 values over 2 sweeps");
    expect(storedBridgeMOhm(s)).toEqual({ value: 12.27, basis: "stored as ohms, read as MΩ (it cannot be ohms)" });
    expect(ampFields(s)[0]).toEqual(["amp_bridge_balance_stored", "12.27 ohms (looks like MΩ stored under ohms)"]);
  });

  it("NaN is not recorded, an absent field is not stored, an export is not read", () => {
    const nan = ampSummary([sw({ bridge_balance: NaN, capacitance_compensation: NaN, bias_current: NaN })])!;
    expect(nan.lines[0]).toBe("bridge balance: not recorded (NaN on all 1)");
    expect(nan.anything).toBe(false);
    expect(storedBridgeMOhm(nan)).toBeNull();
    expect(ampSummary([sw({}), sw({}, 1)])!.lines).toEqual(["none stored: the 2 current-clamp series carry no bridge balance, capacitance compensation or bias current"]);
    expect(ampSummary(undefined)).toBeNull();
    expect(ampFields(null)[0]).toEqual(["amp_bridge_balance_stored", "not read (an export, not the .nwb)"]);
  });

  it("a bridge balance that changes across sweeps gives no single stored value", () => {
    const s = ampSummary([sw({ bridge_balance: 1e7 }), sw({ bridge_balance: 1.5e7 }, 1)])!;
    expect(s.lines[0]).toBe("bridge balance: 1.000e+7 to 1.500e+7 as stored (ohms) = 10 to 15 MΩ, 2 values over 2 sweeps");
    expect(storedBridgeMOhm(s)).toBeNull();
  });
});
