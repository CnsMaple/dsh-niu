const RULES_SECTION = 'shell:niu-rules'

export const name = 'niu-teaching-v2'
export const inject = ['systemPrompt']

export function apply(ctx) {
  ctx.systemPrompt.section({
    name: RULES_SECTION,
    order: 1000,
    text: 'The shell is Niubash (niu -c), a native Windows Bash implementation — not PowerShell, WSL, Git Bash, or MSYS. Use Bash syntax. Load the niubash skill for command inventory, path rules, WPM, and rc/plugin details. pnpm / uv / Conventional Commits rules are enforced by dsh-niu.',
  })
}

apply.inject = inject
