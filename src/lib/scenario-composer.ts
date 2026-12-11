type FillKey = {
  key: string; shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean;
  isComposing: boolean; keyCode: number; repeat: boolean;
};

/** 保留 Shift+Tab 导航、组合快捷键和中文输入法选词。 */
export function isScenarioFillKey(event: FillKey, touchInput: boolean) {
  if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.isComposing || event.keyCode === 229 || event.repeat) return false;
  return event.key === "Tab" || (touchInput && event.key === " ");
}

/** 手机软键盘可能不发 keydown，用明确的单次空格输入补齐。粘贴和输入法提交不触发。 */
export function isScenarioSpaceInput(event: { inputType?: string; data?: string | null; isComposing?: boolean }, value: string) {
  return value === " " && event.inputType === "insertText" && event.data === " " && !event.isComposing;
}
