export const baseName = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

export const dirName = (path: string): string => {
  const at = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return at > 0 ? path.slice(0, at) : "";
};

/** A path as it is read: the home folder is `~`. */
export const tidy = (path: string): string => path.replace(/^(?:\/Users\/[^/]+|\/home\/[^/]+|[A-Z]:\\Users\\[^\\]+)(?=[\\/]|$)/, "~");
