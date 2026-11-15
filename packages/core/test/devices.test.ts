import { describe, expect, it } from "vitest";
import { describeDevice } from "../src/devices.ts";

describe("describeDevice", () => {
  const cases: Array<[string, string, ReturnType<typeof describeDevice>]> = [
    [
      "Chrome on Windows",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      { browser: "Chrome", os: "Windows", kind: "computer" },
    ],
    [
      "Edge on Windows",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
      { browser: "Edge", os: "Windows", kind: "computer" },
    ],
    [
      "Safari on Mac",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
      { browser: "Safari", os: "Mac", kind: "computer" },
    ],
    [
      "Chrome on an Android phone",
      "Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
      { browser: "Chrome", os: "Android", kind: "phone" },
    ],
    [
      "Samsung Internet on Android",
      "Mozilla/5.0 (Linux; Android 13; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36",
      { browser: "Samsung Internet", os: "Android", kind: "phone" },
    ],
    [
      "Safari on iPhone",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
      { browser: "Safari", os: "iPhone", kind: "phone" },
    ],
    [
      "Chrome on iPhone",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
      { browser: "Chrome", os: "iPhone", kind: "phone" },
    ],
    [
      "an Android tablet",
      "Mozilla/5.0 (Linux; Android 13; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      { browser: "Chrome", os: "Android", kind: "tablet" },
    ],
    [
      "Firefox on Linux",
      "Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0",
      { browser: "Firefox", os: "Linux", kind: "computer" },
    ],
    ["our own app", "AiKhane/1.2.0 (Android)", { browser: "AiKhane app", os: "Android", kind: "app" }],
    ["the VS Code extension", "AiKhane-VSCode/0.1.0 (Windows; VS Code)", { browser: "VS Code", os: "Windows", kind: "computer" }],
    ["the extension in Cursor", "AiKhane-VSCode/0.1.0 (Mac; Cursor)", { browser: "Cursor", os: "Mac", kind: "computer" }],
    ["nothing", "", { browser: null, os: null, kind: "unknown" }],
    ["a script", "curl/8.4.0", { browser: null, os: null, kind: "unknown" }],
  ];
  for (const [name, ua, want] of cases) it(name, () => expect(describeDevice(ua)).toEqual(want));
});
