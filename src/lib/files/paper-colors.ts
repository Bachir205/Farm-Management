// The colours of the app on paper and in a workbook. They are those of
// colors.json, written once more here as the tests run these files in Node: one
// of them checks that both say the same.
export const paperColors = {
  ink: "#1F2A21",
  muted: "#5B6558",
  line: "#E2DDD0",
  lineStrong: "#CFC8B6",
  primary: "#2F5D3A",
  primarySoft: "#E3EBDD",
  neutralSoft: "#E9E4D6",
  warn: "#9A4408",
  warnSoft: "#FBE3CC",
  danger: "#A12A21",
  dangerSoft: "#F9DDD8",
} as const;
