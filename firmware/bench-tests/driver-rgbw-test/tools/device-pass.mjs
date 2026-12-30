// Per-device broker password from one master password: remember only the master.
// The same master + controller id always gives the same password, each controller's
// password is different, and one leaked password reveals neither the master nor the others.
// Nothing is saved or sent anywhere. No packages needed.
//
//   node firmware/bench-tests/driver-rgbw-test/tools/device-pass.mjs sl-del-000001
//   node firmware/bench-tests/driver-rgbw-test/tools/device-pass.mjs sl-del-000001 sl-del-000002
//
// The master is typed hidden. "Master check" is a short fingerprint of what you typed: note
// it once; if it ever differs, the master was mistyped (and every password would be wrong).
// Put each password in EMQX (Access Control → Authentication, username = controller id)
// and in boards.ini for that board, or let the tool write them into boards.ini:
//
//   node firmware/bench-tests/driver-rgbw-test/tools/device-pass.mjs --fill
//
// --fill reads every board in boards.ini (next to platformio.ini), sets its MQTT_PASS from
// its DEVICE_ID and prints only which boards were filled, never the passwords.
import { createHash, scryptSync } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline';

// Mirrors MQTT_ID_PATTERN in @smart-light/shared.
const ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}$/;
// No look-alikes (0/O, 1/l/I) and nothing that needs escaping in C strings or .ini files.
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWER = 'abcdefghijkmnpqrstuvwxyz';
const DIGITS = '23456789';
const ALL = UPPER + LOWER + DIGITS;

const BOARDS_INI = new URL('../boards.ini', import.meta.url);
const fill = process.argv.includes('--fill');
const ids = process.argv
  .slice(2)
  .filter((arg) => arg !== '--fill')
  .map((id) => id.trim().toLowerCase());
if ((!fill && !ids.length) || ids.some((id) => !ID_PATTERN.test(id))) {
  console.error('Usage: node device-pass.mjs <controller-id> [more ids]   e.g. sl-del-000001');
  console.error('       node device-pass.mjs --fill      (writes the passwords into boards.ini)');
  process.exit(1);
}
let boardsIni = '';
if (fill) {
  try {
    boardsIni = readFileSync(BOARDS_INI, 'utf8');
  } catch {
    console.error('boards.ini not found. Copy boards.example.ini to boards.ini first.');
    process.exit(1);
  }
}

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: stdin, output: stdout, terminal: stdin.isTTY });
    let muted = false;
    const write = rl._writeToOutput?.bind(rl);
    if (write) {
      rl._writeToOutput = (text) => {
        if (!muted || text === '\r\n' || text === '\n') write(text);
        else write(`\r\x1b[2K${question}${'*'.repeat(rl.line.length)}`);
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (muted) stdout.write('\n');
      resolve(answer);
    });
    muted = true;
  });
}

/** 16 characters in four groups, at least one upper case letter, lower case letter and digit. */
function devicePassword(master, id) {
  // scrypt makes guessing the master from a leaked password slow.
  const bytes = scryptSync(master, `smartlight-bench-device:${id}`, 32, {
    N: 2 ** 15,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  });
  const chars = Array.from(bytes.subarray(0, 16), (byte) => ALL[byte % ALL.length]);
  chars[0] = UPPER[bytes[16] % UPPER.length];
  chars[5] = LOWER[bytes[17] % LOWER.length];
  chars[10] = DIGITS[bytes[18] % DIGITS.length];
  const text = chars.join('');
  return `${text.slice(0, 4)}-${text.slice(4, 8)}-${text.slice(8, 12)}-${text.slice(12, 16)}`;
}

const master = await askHidden('Master password: ');
if (master.length < 10) {
  console.error('Use a master password of at least 10 characters.');
  process.exit(1);
}
const check = createHash('sha256')
  .update(`smartlight-bench-master:${master}`)
  .digest('hex')
  .slice(0, 6);
console.log(`\nMaster check: ${check}   (same every time if the master is typed right)\n`);
if (fill) {
  // Each board: its DEVICE_ID line, then (before the next [section]) its MQTT_PASS line.
  const filled = [];
  const sections = boardsIni.split(/(?=^\[)/m).map((section) => {
    const id = section.match(/-D DEVICE_ID=\\?"([a-z0-9-]+)\\?"/)?.[1];
    if (!id || !ID_PATTERN.test(id) || !/-D MQTT_PASS=/.test(section)) return section;
    filled.push(`  ${(section.match(/^\[([^\]]+)\]/)?.[1] ?? '').padEnd(12)} ${id}`);
    const password = devicePassword(master, id);
    return section.replace(/-D MQTT_PASS=\\?"[^"\\]*\\?"/, `-D MQTT_PASS="${password}"`);
  });
  if (!filled.length) {
    console.error('No board with DEVICE_ID and MQTT_PASS found in boards.ini.');
    process.exit(1);
  }
  writeFileSync(BOARDS_INI, sections.join(''));
  console.log(`Passwords written into boards.ini for:\n${filled.join('\n')}\n`);
} else {
  for (const id of ids) {
    console.log(`  ${id.padEnd(16)} ${devicePassword(master, id)}`);
  }
  console.log('');
}
