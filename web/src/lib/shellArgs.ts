// A custom agent's additional arguments are typed as one line, split the way a POSIX shell splits
// words, but with nothing expanded: quotes ('…', "…") group, a backslash escapes, and $VAR, ~, * and
// $(…) stay as typed. The server gets (and stores) the list, and passes each one to the agent as one
// argv element: no shell ever sees it.

export type ArgsParse = { args: string[]; error: string }

export function splitArgs(line: string): ArgsParse {
  const args: string[] = []
  let cur = ''
  let inWord = false
  let quote: '' | "'" | '"' = ''
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (quote === "'") {
      if (c === "'") quote = ''
      else cur += c
      continue
    }
    if (quote === '"') {
      if (c === '"') quote = ''
      else if (c === '\\' && i + 1 < line.length && '"\\$`'.includes(line[i + 1])) cur += line[++i]
      else cur += c
      continue
    }
    if (c === "'" || c === '"') {
      quote = c
      inWord = true
    } else if (c === '\\') {
      if (i + 1 < line.length) cur += line[++i]
      inWord = true
    } else if (/\s/.test(c)) {
      if (inWord) args.push(cur)
      cur = ''
      inWord = false
    } else {
      cur += c
      inWord = true
    }
  }
  if (quote) return { args, error: `Unclosed ${quote === "'" ? 'single' : 'double'} quote` }
  if (inWord) args.push(cur)
  return { args, error: '' }
}

/** The list as one line that splitArgs reads back the same. */
export function joinArgs(args: string[]): string {
  return args.map((a) => (/^[A-Za-z0-9_\-.,:/=@+%]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`)).join(' ')
}
