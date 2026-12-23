// Command-line parsing for control-openhands: --name value, --name=value,
// bare --flag (true), and positionals; everything after "--" is positional.

// --artifact and --server-env may repeat, as --name value or --name=value;
// every other flag keeps its last value.
const REPEATABLE_FLAGS = new Set(["artifact", "server-env"]);
function addFlag(flags, key, value) {
  flags[key] =
    REPEATABLE_FLAGS.has(key) && flags[key] !== undefined
      ? [].concat(flags[key], value)
      : value;
}

export function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--") {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq > 0) {
        addFlag(flags, arg.slice(2, eq), arg.slice(eq + 1));
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next === undefined || next.startsWith("--")) flags[key] = true;
        else {
          addFlag(flags, key, next);
          i += 1;
        }
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}
