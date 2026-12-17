import { TextareaRenderable } from "@opentui/core"
import { expect, test } from "bun:test"
import { takeDraft } from "../src/component/prompt/draft-stash"
import { createAppFixture } from "./fixture/app"

test("the prompt keeps a cursor style set on its textarea when the theme changes", async () => {
  // Other app tests can leave a home draft in the process-wide stash.
  takeDraft(undefined)
  await using setup = await createAppFixture({
    config: { animations: false, keybinds: { "theme.switch_mode": "f6" } },
  })
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("commands"))
  const prompt = setup.renderer.currentFocusedEditor
  if (!(prompt instanceof TextareaRenderable)) throw new Error("expected the focused prompt textarea")
  const color = prompt.cursorColor

  // A plugin such as a modal editing mode restyles the prompt cursor directly.
  prompt.cursorStyle = { style: "line", blinking: false }
  setup.mockInput.pressKey("F6")
  await setup.renderOnce()
  await Bun.sleep(10)
  await setup.renderOnce()

  expect(prompt.cursorColor).not.toEqual(color)
  expect(prompt.cursorStyle).toMatchObject({ style: "line", blinking: false })
})

test("clicking the prompt places the cursor across wide characters, wrapped lines and scrolling", async () => {
  takeDraft(undefined)
  await using setup = await createAppFixture({ width: 60, height: 24 })
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("commands"))
  const prompt = setup.renderer.currentFocusedEditor
  if (!(prompt instanceof TextareaRenderable)) throw new Error("expected the focused prompt textarea")

  const click = async (col: number, row: number, offset: number) => {
    await setup.mockMouse.click(prompt.x + col, prompt.y + row)
    expect(prompt.cursorOffset).toBe(offset)
  }

  prompt.setText("a界👩‍💻z")
  await setup.renderOnce()
  await click(1, 0, 1)
  await click(3, 0, 3)
  await click(5, 0, 5)
  await click(-1, 0, 5)
  await click(9, 0, 6)

  prompt.setText("x".repeat(prompt.width + 5))
  await setup.renderOnce()
  await click(2, 1, prompt.width + 2)

  const rows = "row\n".repeat(20)
  prompt.setText(rows + "end")
  prompt.cursorOffset = rows.length + 3
  await setup.renderOnce()
  expect(prompt.scrollY).toBeGreaterThan(0)
  await click(1, 0, prompt.scrollY * 4 + 1)
  await click(2, prompt.height - 1, rows.length + 2)
  prompt.setText("")
})
