import type { FqaSession } from "../shared/types";

// Exercises what real answers will contain: code blocks, lists, a screenshot and non-Latin scripts.
const SCREENSHOT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="220">
<rect width="640" height="220" fill="#1e1e1e"/>
<rect width="640" height="26" fill="#2d2d2d"/>
<text x="12" y="18" fill="#ccc" font-family="Consolas" font-size="12">two_sum.py — shared editor (snip)</text>
<text x="16" y="60" fill="#569cd6" font-family="Consolas" font-size="14">def</text>
<text x="52" y="60" fill="#dcdcaa" font-family="Consolas" font-size="14">two_sum(nums, target):</text>
<text x="40" y="86" fill="#6a9955" font-family="Consolas" font-size="14"># return indices of the two numbers adding up to target</text>
<text x="40" y="112" fill="#d4d4d4" font-family="Consolas" font-size="14">...</text>
</svg>`;

const minutesAfter = (start: string, minutes: number) => new Date(Date.parse(start) + minutes * 60000).toISOString();
const START = new Date(Date.now() - 46 * 60000).toISOString();

export const SAMPLE_SESSION: FqaSession = {
  title: "Senior Backend Engineer — Acme (sample)",
  startedAt: START,
  endedAt: minutesAfter(START, 45),
  items: [
    {
      category: "Introduction",
      question: "Tell me about yourself and what you're working on now.",
      askedAt: minutesAfter(START, 2),
      model: "claude-opus-5-5",
      youSaid: "I'm a backend engineer, mostly Node and Postgres, currently leading the payments migration.",
      answer:
        "I'm a backend engineer with six years on high-traffic Node and Postgres systems.\n\n" +
        "- **Now:** leading our payments migration to an event-driven design\n" +
        "- **Before:** built the internal rate-limiting service used by 40+ teams\n" +
        "- **Why Acme:** your API platform is the kind of scale problem I enjoy",
    },
    {
      category: "System design",
      question: "How would you design a rate limiter for our public API?",
      askedAt: minutesAfter(START, 9),
      model: "claude-opus-5-5",
      answer:
        "Use a **token bucket per API key**, stored in Redis, checked at the gateway.\n\n" +
        "1. Key: `rl:{apiKey}:{route}` holding tokens and last refill time\n" +
        "2. Refill and decrement atomically in one Lua script\n" +
        "3. Return `429` with `Retry-After` when empty\n\n" +
        "```lua\nlocal tokens = tonumber(redis.call('HGET', KEYS[1], 't') or ARGV[1])\n" +
        "-- refill based on elapsed time, then take one token\n```",
    },
    {
      category: "Coding",
      question: "Solve two-sum in linear time (shared editor on screen).",
      askedAt: minutesAfter(START, 21),
      model: "claude-opus-5-5",
      screenshots: [`data:image/svg+xml;charset=utf-8,${encodeURIComponent(SCREENSHOT_SVG)}`],
      answer:
        "One pass with a hash map from value to index: **O(n) time, O(n) space**.\n\n" +
        "```python\ndef two_sum(nums, target):\n    seen = {}\n    for i, n in enumerate(nums):\n" +
        "        if target - n in seen:\n            return [seen[target - n], i]\n        seen[n] = i\n    return []\n```",
    },
    {
      category: "Behavioral",
      question: "Tell me about a time you disagreed with a teammate.",
      askedAt: minutesAfter(START, 34),
      model: "claude-sonnet-5-5",
      youSaid: "We disagreed on whether to shard early; I proposed a benchmark and we agreed on the data.",
      answer:
        "**Situation:** a teammate wanted to shard the orders table before launch.\n\n" +
        "**Action:** I proposed a one-day load test against production-sized data instead of debating.\n\n" +
        "**Result:** a single node held 4× projected peak, so we shipped two weeks earlier and sharded a year later.",
    },
    {
      category: "Rendering check",
      question: "Unicode check — café · naïve · → · ✓ · नमस्ते · 你好",
      askedAt: minutesAfter(START, 44),
      answer: "Devanagari (नमस्ते, धन्यवाद) and Chinese (你好, 谢谢) should render with real glyphs, not boxes.",
    },
  ],
};
