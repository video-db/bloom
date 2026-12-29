const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { bundleId } = require('../src/main/update-signers');
const { verifyMacSignature, verifyDmg } = require('./verify-mac-signature');

const minute = 60_000;
const options = { stdio: 'pipe', encoding: 'utf8', timeout: minute, killSignal: 'SIGKILL', maxBuffer: 8 * 1024 * 1024 };

const finalStatuses = new Set(['Accepted', 'Invalid', 'Rejected']);
const delays = [30_000, minute, 2 * minute, 5 * minute];

// DMG staging is synchronous. Keep the pause inside it, before checksums are taken.
function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function diagnostics(profile, log) {
  const home = os.homedir();
  const seen = new Set();
  function redact(text) {
    return text.split('\n').map(line => {
      if (/--keychain-profile|Command failed:|\bxcrun\s|\bcodesign\s+-|\bnotarytool\s+(history|submit|wait|log)\b|\bstapler\s+(staple|validate)\b/i.test(line))
        return '[command omitted]';
      const clean = profile ? line.replaceAll(profile, '[redacted]') : line;
      return clean.replaceAll(home, '~');
    }).join('\n');
  }
  function report(error) {
    const { stdout, cmd, message } = error;
    let { stderr } = error;
    // osx-sign returns execFile's error. Only the suffix after the exact command is stderr.
    if (!stderr && typeof cmd === 'string' && cmd.startsWith('codesign ')) {
      const prefix = 'Command failed: ' + cmd + '\n';
      if (typeof message === 'string' && message.startsWith(prefix)) stderr = message.slice(prefix.length);
    }
    const text = [stdout, stderr].filter(stream => typeof stream === 'string' || Buffer.isBuffer(stream))
      .map(stream => stream.toString().trimEnd()).filter(Boolean).join('\n').replace(/\r\n?/g, '\n');
    if (!text || /[\x00-\x08\x0b-\x1f\ufffd]/.test(text)) return;
    const tail = redact(text.split('\n').slice(-20).join('\n'));
    if (seen.has(tail)) return;
    seen.add(tail);
    log(tail);
  }
  return { redact, report };
}

function command(run, tool, args, failure, report, timeout = minute) {
  try {
    return run(tool, args, { ...options, timeout });
  } catch (error) {
    report(error);
    throw new Error(failure);
  }
}

function notary(profile, args) {
  if (!profile?.trim()) throw new Error('Set RECORD_MD_NOTARY_PROFILE.');
  return ['notarytool', ...args, '--keychain-profile', profile];
}

function checkNotary(profile, run = execFileSync, log = console.log) {
  command(run, 'xcrun', notary(profile, ['history']), 'Cannot reach Apple’s notary service with RECORD_MD_NOTARY_PROFILE.',
    diagnostics(profile, log).report);
}

function result(text) {
  try {
    const raw = String(text);
    const reply = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
    return reply || {};
  } catch {
    return {};
  }
}

// Submit separately so the ID is visible immediately, even during a long wait.
// A lost response may include the submission URL. Never repeat an ambiguous upload.
function submit(upload, profile, run, report) {
  const args = notary(profile, ['submit', upload, '--output-format', 'json']);
  let reply;
  try {
    reply = result(run('xcrun', args, { ...options, timeout: 30 * minute }));
  } catch (error) {
    report(error);
    reply = result(error.stdout);
    const text = [error.stdout, error.stderr, error.message].join(' ');
    reply.id ||= /submissions\/([a-f0-9-]{36})/i.exec(text)?.[1];
  }
  if (!/^[a-f0-9-]{36}$/i.test(reply.id || ''))
    throw new Error('Apple returned no notarisation submission ID. Check submission history before retrying.');
  return reply;
}

function notarize(file, { profile, run = execFileSync, log = console.log, pause = sleep }) {
  const { redact, report } = diagnostics(profile, log);
  const work = file.endsWith('.app') ? fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-upload-')) : null;
  let reply;
  try {
    const upload = work ? path.join(work, 'app.zip') : file;
    if (work) command(run, 'ditto', ['-c', '-k', '--keepParent', file, upload], 'Cannot archive app for Apple.', report, 5 * minute);
    reply = submit(upload, profile, run, report);
  } finally {
    if (work) fs.rmSync(work, { recursive: true, force: true });
  }
  const { id } = reply;
  log(redact('Apple submission ' + id));
  const wait = notary(profile, ['wait', id, '--timeout', '90m', '--output-format', 'json']);
  let failures = 0;
  let inProgress = 0;
  let attempts = 0;
  while (!finalStatuses.has(reply.status)) {
    attempts++;
    try {
      reply = result(run('xcrun', wait, { ...options, timeout: 95 * minute }));
    } catch (error) {
      report(error);
      // The tool may print Apple's status and still exit with an error.
      reply = result(error.stdout);
    }
    if (finalStatuses.has(reply.status)) break;
    // A full wait already gave Apple 90 minutes. Only unanswered calls need a pause.
    if (reply.status === 'In Progress') inProgress++;
    if (inProgress === 3 || attempts === delays.length + 1) {
      const count = attempts === 3 ? 'three' : attempts === 4 ? 'four' : 'five';
      throw new Error(redact(`No final answer from Apple for submission ${id} after ${count} waits.`));
    }
    if (reply.status !== 'In Progress') pause(delays[failures++]);
  }
  if (reply.status !== 'Accepted') {
    let appleLog;
    try {
      appleLog = JSON.parse(run('xcrun', notary(profile, ['log', id]), options),
        (_, value) => typeof value === 'string' ? redact(value) : value);
    } catch {
      appleLog = 'Apple’s notarisation log was unavailable.';
    }
    log(JSON.stringify(appleLog, null, 2).replaceAll(profile, '[redacted]'));
    throw new Error(redact(`Apple refused submission ${id} (${reply.status}).`));
  }
  // The ticket may take time to become available after acceptance.
  for (let attempt = 0; ; attempt++) {
    try {
      run('xcrun', ['stapler', 'staple', file], options);
      return;
    } catch (error) {
      report(error);
      if (attempt === delays.length)
        throw new Error(redact('Cannot staple Apple’s ticket. Submission ' + id + '.'));
      pause(delays[attempt]);
    }
  }
}

async function finishApp(app, {
  signer, profile, sign = require('@electron/osx-sign').signAsync, run, display, log = console.log, pause,
}) {
  if (signer && !profile?.trim()) throw new Error('Set RECORD_MD_NOTARY_PROFILE.');
  try {
    await sign({
      app, platform: 'darwin', identity: signer || '-', identityValidation: false,
      preAutoEntitlements: false, preEmbedProvisioningProfile: false,
      optionsForFile: () => ({
        entitlements: path.join(__dirname, 'entitlements.mac.plist'),
        hardenedRuntime: Boolean(signer),
        timestamp: signer ? undefined : 'none',
      }),
    });
  } catch (error) {
    diagnostics(profile, log).report(error);
    throw new Error('Cannot sign the Mac app and its nested code.');
  }
  if (signer) notarize(app, { profile, run, log, pause });
  verifyMacSignature(app, { signer, run, display });
}

function finishDmg(file, { signer, profile, run = execFileSync, display, log = console.log, pause }) {
  // Give the image the same identifier as the app for the updater's requirement.
  command(run, 'codesign', ['--force', '--identifier', bundleId, '--options', 'runtime',
    '--timestamp', '--sign', signer, file], 'Cannot sign the Mac disk image.', diagnostics(profile, log).report, 5 * minute);
  notarize(file, { profile, run, log, pause });
  verifyDmg(file, { signer, run, display });
}

module.exports = { checkNotary, finishApp, finishDmg };
