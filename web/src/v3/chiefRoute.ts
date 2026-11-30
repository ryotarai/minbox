// Where a Chief task opens. While Chief's floating panel is at hand (desktop and tablet, Chief's own page
// not the view: ChiefFloat), a task of Chief's opens there, the main view staying where it is; anywhere
// else (a phone's Chief tab, Chief's own page, no Chief) it opens in Chief's page as any agent's task.
// Every way of opening a task asks here first: useNav().task, a linked tsk_/req_ id (refs.ts), the palette,
// the switcher, a notification's click (lib/push.ts). A plain module, so all of them can use it.

/** Opens the task in Chief's panel when it is Chief's and the panel is at hand: true when it did. */
type Handler = (task: string, session?: string | null) => boolean

let handler: Handler | null = null

/** ChiefFloat sets it while its panel is at hand (and clears it, null, when not). */
export function setChiefTaskHandler(h: Handler | null) {
  handler = h
}

/** Opens a task in Chief's floating panel when it is Chief's and the panel is at hand; false: open it as
 *  usual. session: the agent the caller would open it in, when it knows it (another agent's: false). */
export function openChiefTask(task: string, session?: string | null): boolean {
  return handler ? handler(task, session) : false
}
