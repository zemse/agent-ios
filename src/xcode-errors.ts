const DEVELOPER_DIR_HINT =
  "Xcode developer tools not found. Set DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer " +
  "or run: sudo xcode-select -s /Applications/Xcode.app/Contents/Developer";

const UNLOCK_HINT =
  "The device must be unlocked (and trusted) while WebDriverAgent starts. " +
  "Unlock the device and try again.";

// True if the output says an Xcode tool (devicectl, simctl, xcodebuild) is missing
export const isToolNotFound = (text: string): boolean =>
  /unable to find utility|missing DEVELOPER_DIR path|xcrun: error: invalid active developer path|command not found|ENOENT|requires Xcode|tool 'xcodebuild' requires/i.test(
    text,
  );

// True if the output says WDA failed because the device is locked or prompted for auth
export const isDeviceLocked = (text: string): boolean =>
  /authentication cancelled|device is locked|device was not, or could not be, unlocked|passcode protected|unlock the device/i.test(
    text,
  );

// Append an actionable hint to an error from an Xcode tool when we recognise it.
// `context` is the full tool output to scan when the message only has a few lines of it.
export const withXcodeHint = (message: string, context: string = message): string => {
  if (isToolNotFound(context)) return `${message}\n${DEVELOPER_DIR_HINT}`;
  if (isDeviceLocked(context)) return `${message}\n${UNLOCK_HINT}`;
  return message;
};
