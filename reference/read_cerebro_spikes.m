function S = read_cerebro_spikes(path)
%READ_CEREBRO_SPIKES  Read one cerebro spike file and prove it arrived intact.
%
%   S = read_cerebro_spikes(path) reads a <cell>.r<N>.spikes.json file written
%   by cerebro (docs/spike-file.md) and returns its contents as a struct.
%   S.times is a column of doubles, in seconds from S.timeZero.
%   Fields that Igor never recorded (S.timeZero.series, S.review.reviewed, ...)
%   come back empty ([]) in files made from Igor experiments: test with isempty.
%
%   It errors unless: the format and version are the ones this reader knows,
%   the number of times equals S.n, and the SHA-256 of the times (as
%   little-endian float64 bytes) equals S.sha256. So a value that was rounded,
%   dropped or altered anywhere between cerebro and here is caught, not used.
%
%   This is a REFERENCE reader, kept in the cerebro repository to show the
%   contract can be met from MATLAB. Tools that use the files own their reader.

    S = jsondecode(fileread(path));
    if ~isfield(S, 'format') || ~strcmp(S.format, 'cerebro-spikes')
        error('read_cerebro_spikes:format', 'Not a cerebro spike file: %s', path);
    end
    if S.version ~= 1
        error('read_cerebro_spikes:version', 'Spike file version %g is not understood (this reader knows 1).', S.version);
    end

    t = S.times;
    if isempty(t)
        t = zeros(0, 1);   % jsondecode gives [] (0x0) for an empty list
    end
    if ~isa(t, 'double')
        error('read_cerebro_spikes:times', 'times is not a list of numbers.');
    end
    t = t(:);
    if numel(t) ~= S.n
        error('read_cerebro_spikes:count', '%d times but n says %d.', numel(t), S.n);
    end

    % MATLAB runs only on little-endian machines, so typecast gives the bytes the hash was made from
    md = java.security.MessageDigest.getInstance('SHA-256');
    if ~isempty(t)   % Java refuses an empty array; the hash of no bytes needs no update
        md.update(typecast(t, 'uint8'));
    end
    digest = typecast(md.digest(), 'uint8');
    sha = lower(reshape(dec2hex(digest, 2)', 1, []));
    if ~strcmp(sha, S.sha256)
        error('read_cerebro_spikes:hash', 'The times do not match their hash: the file was altered or mis-read.');
    end
    S.times = t;
end
