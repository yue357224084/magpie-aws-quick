// Return an argument vector, never a command string interpreted by a shell.
export function openCommand(target, platform = process.platform) {
  const url = new URL(target)
  if (!["http:", "https:", "ccswitch:"].includes(url.protocol) || url.username || url.password || /[\x00-\x1f\x7f]/.test(String(target)))
    throw new Error("only safe HTTP(S) or CC Switch links can be opened")
  return platform === "darwin" ? ["open", [url.href]] : platform === "win32" ? ["explorer.exe", [url.href]] : ["xdg-open", [url.href]]
}
