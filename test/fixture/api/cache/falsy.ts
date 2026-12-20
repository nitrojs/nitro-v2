export default defineCachedEventHandler(
  (event) => {
    const kind = getQuery(event).kind;
    if (kind === "false") {
      return false;
    }
    if (kind === "zero") {
      return 0;
    }
    return "";
  },
  {
    swr: true,
    maxAge: 60,
  },
);
