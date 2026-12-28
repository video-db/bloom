const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

// Each folder Record.md has written in during this run, as it was then: where it really is and
// which folder it is. A folder replaced while Record.md runs (moved away and another put in its
// place, or made a link to somewhere else) is not followed: writing the sign-in or the library
// there would put it in a place the person did not choose, or over another copy's files. The
// write is refused instead, as a full disk would be, and the files already there stay as they are.
const folders = new Map();

function folderMoved() {
  const error = new Error('the data folder was replaced while Record.md was running');
  error.code = 'EFOLDERMOVED';
  return error;
}

const seen = (dir) => {
  const real = fs.realpathSync(dir);
  const stat = fs.statSync(real);
  if (!stat.isDirectory()) throw folderMoved();
  return { real, dev: stat.dev, ino: stat.ino };
};
const missing = (error) => error.code === 'ENOENT' || error.code === 'ENOTDIR';

// The folder a file goes in, made (owner only) if it is not there. A folder that is gone is made
// again only where it was: its nearest folder still there must be the one it was in.
function sameFolder(dir) {
  const was = folders.get(dir);
  let now = null;
  try {
    now = seen(dir);
  } catch (error) {
    if (!missing(error)) throw error;
  }
  if (now && was && (now.real !== was.real || now.dev !== was.dev || now.ino !== was.ino))
    throw folderMoved();
  if (!now) {
    if (was) {
      let at = dir;
      let real = was.real;
      while (!fs.existsSync(at) && path.dirname(at) !== at) {
        at = path.dirname(at);
        real = path.dirname(real);
      }
      if (fs.realpathSync(at) !== real) throw folderMoved();
    }
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    now = seen(dir);
  }
  folders.set(dir, now);
}

function atomicWrite(file, bytes) {
  sameFolder(path.dirname(file));
  const temporary = `${file}.${randomUUID()}.tmp`;
  let fd;
  try {
    fd = fs.openSync(temporary, 'wx', 0o600);
    fs.writeFileSync(fd, bytes);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(temporary, file);
    // Windows does not support opening directories for fsync through this API.
    if (process.platform !== 'win32') {
      const directory = fs.openSync(path.dirname(file), 'r');
      try {
        fs.fsyncSync(directory);
      } finally {
        fs.closeSync(directory);
      }
    }
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    fs.rmSync(temporary, { force: true });
  }
}

// Notes the folder as it is now, before anything is written in it: called when a store opens,
// so a folder replaced before its first write is caught too. One that is not there yet, or not
// a folder, is noted at the first write instead (which then fails as it would have).
function pinFolder(dir) {
  try {
    if (!folders.has(dir)) folders.set(dir, seen(dir));
  } catch {
    /* noted, or refused, at the first write */
  }
}

module.exports = { atomicWrite, pinFolder };
