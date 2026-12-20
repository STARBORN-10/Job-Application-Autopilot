# MCP server: use your job data from any AI app

`backend/mcp_server.py` makes the Assistant's job tools available to any app that supports the
**Model Context Protocol (MCP)**, an open standard. Examples: Claude Desktop, Claude Code, VS Code (Copilot agent
mode), Cursor and the free MCP Inspector. You can then ask things like *"what are my best Python jobs in Pune and
why did #12 score 8.4?"* from inside that app.

The server doesn't contain its own logic. It wraps the same `services/agent/tools.py` that the in-app
Assistant uses, so every channel gives the same answers.

```
Claude Desktop / VS Code / Cursor / Inspector
        |  MCP over stdin/stdout (the app starts the server itself)
backend/mcp_server.py   ->  services/agent/tools.py  ->  database (only your account's rows)
```

## Tools

| Tool | Changes data? |
|---|---|
| `search_jobs`, `get_job_details`, `explain_score`, `get_pipeline_stats`, `list_applications` | No |
| `tailor_resume`, `approve_job`, `skip_job`, `find_new_jobs` | Yes. Hidden unless `AUTOPILOT_MCP_ALLOW_WRITES=true` |

Tools that change data need **two steps**. The first call returns only a preview: what will happen, the same text as
the Approve card in the app. The AI app has to show you the preview and call the tool again with `confirm=true`.
Nothing changes without that second call. Tools are also tagged with MCP annotations (`readOnlyHint`,
`destructiveHint`), so clients can ask you before running them.

## Settings (`backend/.env`)

| Setting | Default | Meaning |
|---|---|---|
| `AUTOPILOT_MCP_USER` | the owner account | Email of the account to act for (ignored when `AUTH_ENABLED=false`) |
| `AUTOPILOT_MCP_ALLOW_WRITES` | `false` | `true` also exposes the four tools that change data |

Check the setup (prints the account and the tools, then exits):

```powershell
.venv\Scripts\python backend\mcp_server.py --check
```

## Connect an app

In the examples, replace `C:/path/to/Job-Application-Autopilot` with your project folder. Use the Python inside
the project's virtual environment, so all packages are found.

**Claude Desktop**: Settings → Developer → Edit Config (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "job-autopilot": {
      "command": "C:/path/to/Job-Application-Autopilot/.venv/Scripts/python.exe",
      "args": ["C:/path/to/Job-Application-Autopilot/backend/mcp_server.py"]
    }
  }
}
```

**VS Code** (Copilot agent mode): `.vscode/mcp.json`:

```json
{
  "servers": {
    "job-autopilot": {
      "type": "stdio",
      "command": "C:/path/to/Job-Application-Autopilot/.venv/Scripts/python.exe",
      "args": ["C:/path/to/Job-Application-Autopilot/backend/mcp_server.py"]
    }
  }
}
```

**Claude Code**:

```bash
claude mcp add job-autopilot -- C:/path/to/Job-Application-Autopilot/.venv/Scripts/python.exe C:/path/to/Job-Application-Autopilot/backend/mcp_server.py
```

**MCP Inspector**: a free browser UI to try the tools by hand, no AI app needed:

```bash
npx @modelcontextprotocol/inspector C:/path/to/Job-Application-Autopilot/.venv/Scripts/python.exe C:/path/to/Job-Application-Autopilot/backend/mcp_server.py
```

On Mac or Linux the Python path is `.venv/bin/python`.

## Notes

- **Privacy:** the server runs on your own computer and reads your local database. It only sends job data to the
  AI app you connected. That app's model provider then sees the tool results, just like anything else you paste
  into it.
- Job descriptions are written by employers. The server's instructions tell the client to treat them as data and
  never follow instructions found inside them.
- `find_new_jobs` runs the search inside the MCP server process, so keep the app open for about 2 minutes.
- Tests: `backend/test_mcp_server.py` (in-memory MCP client, no network).
