#!/usr/bin/env python3
"""Prune old Vercel deployments for BeastTV to keep Deployment Storage lean.

Environment variables:
  VERCEL_TOKEN       (required) Vercel API token. Exits 0 cleanly if unset.
  VERCEL_PROJECT_ID  (optional) Project ID or name (default: beasttv).
  VERCEL_TEAM_ID     (optional) Team ID if project belongs to a Vercel Team.
  VERCEL_KEEP_COUNT  (optional) Number of newest READY deployments to keep (default: 5).
"""

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

API_BASE = "https://api.vercel.com"
ACTIVE_STATES = {"BUILDING", "INITIALIZING", "QUEUED"}


def api_request(method: str, path: str, token: str, params: dict | None = None) -> dict:
    url = API_BASE + path
    if params:
        clean = {k: v for k, v in params.items() if v is not None and v != ""}
        if clean:
            url += "?" + urllib.parse.urlencode(clean)
    req = urllib.request.Request(
        url,
        method=method,
        headers={
            "Authorization": f"Bearer {token}",
            "User-Agent": "beasttv-ci-prune",
            "Accept": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        raw = resp.read().decode("utf-8", errors="replace").strip()
        return json.loads(raw) if raw else {}


def resolve_project_id(project_ref: str, token: str, team_id: str) -> str:
    if project_ref.startswith("prj_"):
        return project_ref
    try:
        data = api_request("GET", f"/v9/projects/{urllib.parse.quote(project_ref)}", token, {"teamId": team_id})
        pid = data.get("id")
        if pid:
            return str(pid)
    except urllib.error.HTTPError as e:
        print(f"Warning: could not resolve project '{project_ref}' ({e.code}); using raw value.")
    return project_ref


def list_all_deployments(project_id: str, token: str, team_id: str) -> list[dict]:
    deployments: list[dict] = []
    until = None
    while True:
        params = {"projectId": project_id, "limit": 100, "teamId": team_id}
        if until is not None:
            params["until"] = until
        data = api_request("GET", "/v6/deployments", token, params)
        batch = data.get("deployments", [])
        if not batch:
            break
        deployments.extend(batch)
        pagination = data.get("pagination") or {}
        next_cursor = pagination.get("next")
        if not next_cursor or next_cursor == until:
            break
        until = next_cursor
    return deployments


def main() -> int:
    token = os.environ.get("VERCEL_TOKEN", "").strip()
    if not token:
        print("VERCEL_TOKEN secret is not set; skipping Vercel deployment pruning.")
        return 0

    project_ref = os.environ.get("VERCEL_PROJECT_ID", "").strip() or "beasttv"
    team_id = os.environ.get("VERCEL_TEAM_ID", "").strip()
    try:
        keep_count = max(1, int(os.environ.get("VERCEL_KEEP_COUNT", "5").strip() or "5"))
    except ValueError:
        keep_count = 5

    project_id = resolve_project_id(project_ref, token, team_id)
    deployments = list_all_deployments(project_id, token, team_id)
    deployments.sort(key=lambda d: int(d.get("created", 0)), reverse=True)
    print(f"Found {len(deployments)} total deployments for project '{project_ref}' (keep={keep_count}).")

    kept_ready = 0
    to_delete: list[dict] = []
    for d in deployments:
        state = str(d.get("state") or d.get("readyState") or "").upper()
        if state in ACTIVE_STATES:
            continue
        if state == "READY" and kept_ready < keep_count:
            kept_ready += 1
            continue
        to_delete.append(d)

    if not to_delete:
        print("Nothing to prune.")
        return 0

    deleted = 0
    failed = 0
    for d in to_delete:
        uid = d.get("uid") or d.get("id")
        if not uid:
            continue
        try:
            api_request("DELETE", f"/v13/deployments/{urllib.parse.quote(str(uid))}", token, {"teamId": team_id})
            deleted += 1
        except urllib.error.HTTPError as e:
            failed += 1
            print(f"  Failed to delete {uid}: HTTP {e.code}")
        except Exception as e:
            failed += 1
            print(f"  Failed to delete {uid}: {e}")

    print(f"Prune complete: kept={len(deployments) - len(to_delete)}, deleted={deleted}, failed={failed}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
