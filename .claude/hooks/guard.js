// ======================================================================
// PreToolUse guard: blocks edits of lockfiles/secrets and deleting
// node_modules or lockfiles. Exit 2 = block, stderr goes to Claude.
// ======================================================================
const path = require('path');

const PROTECTED_FILE = /^(package-lock\.json|yarn\.lock|\.mcp\.json|\.env(\..+)?)$/i;
const DELETE_COMMAND =
  /\b(rm|rmdir|rd|del|erase|ri|Remove-Item|rimraf)\b[^\n|;&]*\b(node_modules|package-lock\.json|yarn\.lock)\b/i;

let raw = '';
process.stdin.on('data', (chunk) => (raw += chunk));
process.stdin.on('end', () => {
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    process.exit(0); // fail open on unreadable input
  }
  const toolInput = input.tool_input ?? {};

  const fileName = path.basename(String(toolInput.file_path ?? ''));
  if (fileName && fileName !== '.env.example' && PROTECTED_FILE.test(fileName)) {
    process.stderr.write(`Blocked by .claude/hooks/guard.js: ${fileName} is protected. Ask the user to change it.`);
    process.exit(2);
  }

  const command = String(toolInput.command ?? '');
  if (DELETE_COMMAND.test(command)) {
    process.stderr.write('Blocked by .claude/hooks/guard.js: never delete node_modules, package-lock.json or yarn.lock.');
    process.exit(2);
  }

  process.exit(0);
});
