# SagaBurst — Claude Code 入口

專案規則與文件的正本在 `ai_share/`；本檔只負責讓 Claude Code 載入，不另存副本。

@ai_share/AGENTS.md

- 專案 skills：`.claude/skills/*`、`.cursor/skills/*`、`.grok/skills/*` 為指向 `ai_share/skills/*` 的連結，新增 skill 請放在 `ai_share/skills/` 並補上同名連結。
- 測試規範：新增或修改自動化測試前先閱讀 `tests/AGENTS.md`。
