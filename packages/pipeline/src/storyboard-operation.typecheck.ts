import type { StoryboardOperationOptions } from "./storyboard-operation.js"

// Compiled by the ordinary pipeline tsc build (unlike runtime __tests__).
// Never invoked: source capabilities are required, even when no guide is named.
function checkOperationSourceContract(options: StoryboardOperationOptions) {
  const { inputSources: _sources, ...withoutSources } = options
  // @ts-expect-error Missing caller source capability is not an operation.
  const missing: StoryboardOperationOptions = withoutSources
  // @ts-expect-error Bare directory strings do not provide effective guide content.
  const directoryOnly: StoryboardOperationOptions = { ...options, inputSources: "/prompts" }
  // @ts-expect-error A source object must provide the effective guide capability.
  const missingResolver: StoryboardOperationOptions = { ...options, inputSources: { promptsDir: "/prompts" } }
  return [missing, directoryOnly, missingResolver]
}
void checkOperationSourceContract
