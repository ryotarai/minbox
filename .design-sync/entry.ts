// The minbox design system's entry for design-sync: the components of web/src, re-exported as they
// are (nothing reimplemented). build.sh generates the .d.ts of this file into .cache/build/types.

// Common parts (web/src/components/ui.tsx), the pros/cons lists, and the icon set.
export * from '../web/src/components/ui'
export { ProsCons, ChoicesProsCons } from '../web/src/components/ProsCons'
export * from '../web/src/components/icons'
// The icon set as one namespace too: its card is the icon gallery (the Icon* exports have no card each).
export * as Icons from '../web/src/components/icons'

// v3 screen parts (web/src/v3/parts.tsx). They read the app context: render them inside
// PreviewAppProvider (.design-sync/mock/preview-app.tsx), which supplies it with fixed data.
export {
  TaskChip,
  TaskBadge,
  WorkingLine,
  StatusDot,
  Bar,
  Steps,
  SendKey,
  AnswerBar,
  MessageView,
  QuestionBlock,
  ActionBlock,
  TaskLinks,
  BackButton,
  ProjectChips,
  TaskPicker,
} from '../web/src/v3/parts'
