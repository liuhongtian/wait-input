# wait-input 开发约定

- 改动完成后，先运行 `npm run typecheck` 和 `npm test`，通过后提交，并直接强制推送到 `origin` 的 `main`（`git push --force-with-lease origin main`），不需要再询问。
- 提交说明用中文，一句话概括改动。
- 发布到 npm 需要用户明确要求。`npm publish` 要在浏览器里做双重验证，由用户本人运行。
