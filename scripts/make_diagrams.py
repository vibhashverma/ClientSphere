"""Generates diagrams used by the explanation PDF (matplotlib only)."""
import pathlib

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import FancyBboxPatch

OUT = pathlib.Path("reports/project-explanation/diagrams")
OUT.mkdir(parents=True, exist_ok=True)


def box(ax, x, y, w, h, text, fc="#dbeafe", ec="#1d4ed8", fs=9):
    ax.add_patch(FancyBboxPatch((x, y), w, h, boxstyle="round,pad=0.02,rounding_size=0.08", fc=fc, ec=ec, lw=1.4))
    ax.text(x + w / 2, y + h / 2, text, ha="center", va="center", fontsize=fs, wrap=True)


def arrow(ax, a, b, label=""):
    ax.annotate("", xy=b, xytext=a, arrowprops=dict(arrowstyle="->", color="#334155", lw=1.3))
    if label:
        ax.text((a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + 0.12, label, ha="center", fontsize=7.5, color="#334155")


def canvas(w=10, h=5.2):
    fig, ax = plt.subplots(figsize=(w, h))
    ax.set_xlim(0, 10)
    ax.set_ylim(0, h)
    ax.axis("off")
    return fig, ax


# 1 architecture
fig, ax = canvas()
box(ax, 0.2, 2.2, 1.5, 0.9, "Browser", "#f1f5f9", "#475569")
box(ax, 2.3, 2.2, 1.7, 0.9, "Next.js web\n:3100", "#dbeafe")
box(ax, 4.7, 2.2, 1.9, 0.9, "Express API\n:4200\n(only CRM writer)", "#dcfce7", "#15803d")
box(ax, 7.6, 3.7, 2.0, 0.9, "FastAPI intelligence\n:8200 (stateless)", "#fef9c3", "#a16207")
box(ax, 7.6, 2.2, 2.0, 0.9, "PostgreSQL\n(system of record)", "#fee2e2", "#b91c1c")
box(ax, 4.7, 0.4, 1.9, 0.9, "Worker\n(automation)", "#ede9fe", "#6d28d9")
box(ax, 0.2, 0.4, 3.6, 0.9, "External lead form / telephony webhook\n(API key / HMAC signature)", "#f1f5f9", "#475569", 8)
arrow(ax, (1.7, 2.65), (2.3, 2.65)); arrow(ax, (4.0, 2.65), (4.7, 2.65), "/api/v1 rewrite")
arrow(ax, (6.6, 2.65), (7.6, 2.65), "SQL"); arrow(ax, (6.0, 3.1), (7.6, 4.0), "visible rows only")
arrow(ax, (5.65, 1.3), (5.65, 2.2)); arrow(ax, (6.6, 0.85), (8.3, 2.2), "claim jobs (SKIP LOCKED)")
arrow(ax, (3.8, 0.85), (4.7, 2.3))
ax.text(5, 5.0, "ClientSphere architecture", ha="center", fontsize=12, weight="bold")
fig.savefig(OUT / "architecture.png", dpi=170, bbox_inches="tight"); plt.close(fig)

# 2 authorization flow
fig, ax = canvas(10, 2.8)
steps = ["JWT\n(sub)", "User row\nrole, tenant,\nactive", "Role scope\norg/team/\nown/none", "Ownership +\nteam tree", "Shares +\nopp team +\nindirect", "Field\nrestrictions", "Sensitive-\naccess log"]
for i, s in enumerate(steps):
    box(ax, 0.1 + i * 1.42, 0.8, 1.25, 1.1, s, "#dcfce7" if i < 5 else "#fef9c3", "#15803d" if i < 5 else "#a16207", 8)
    if i:
        arrow(ax, (0.1 + i * 1.42 - 0.17, 1.35), (0.1 + i * 1.42, 1.35))
ax.text(5, 2.5, "Authorization pipeline applied on every read path", ha="center", fontsize=11, weight="bold")
fig.savefig(OUT / "authorization.png", dpi=170, bbox_inches="tight"); plt.close(fig)

# 3 ER (core)
fig, ax = canvas(10, 5.6)
nodes = {
    "organizations": (0.2, 4.4), "users": (2.4, 4.4), "teams /\nteam_members": (4.6, 4.4), "leads": (7.0, 4.4),
    "contacts": (0.2, 2.5), "contact_companies": (2.4, 2.5), "companies": (4.9, 2.5), "opportunities": (7.0, 2.5),
    "pipelines /\nstages /\ntransitions": (7.0, 0.5), "opportunity_team_\nmembers": (4.4, 0.5), "stage_history": (2.2, 0.5),
    "activities": (0.2, 0.5),
}
for n, (x, y) in nodes.items():
    box(ax, x, y, 2.0, 0.85, n, "#dbeafe", "#1d4ed8", 8)
for a, b in [("organizations", "users"), ("users", "teams /\nteam_members"), ("contacts", "contact_companies"), ("contact_companies", "companies"),
             ("opportunities", "contacts"), ("opportunities", "companies"), ("opportunities", "pipelines /\nstages /\ntransitions"),
             ("opportunities", "opportunity_team_\nmembers"), ("opportunities", "stage_history"), ("users", "leads")]:
    ax.annotate("", xy=(nodes[b][0] + 1.0, nodes[b][1] + 0.42), xytext=(nodes[a][0] + 1.0, nodes[a][1] + 0.42), arrowprops=dict(arrowstyle="-", color="#64748b", lw=1))
ax.text(5, 5.5, "Core ER overview (every table also carries organization_id)", ha="center", fontsize=11, weight="bold")
fig.savefig(OUT / "er.png", dpi=170, bbox_inches="tight"); plt.close(fig)

# 4 automation state machine
fig, ax = canvas(10, 3.2)
st = {"pending": (0.3, 1.2), "running": (2.6, 1.2), "succeeded": (5.0, 2.1), "failed": (5.0, 1.2), "dead": (7.4, 1.2), "skipped_loop /\ncancelled": (5.0, 0.2)}
for n, (x, y) in st.items():
    box(ax, x, y, 1.9, 0.7, n, "#ede9fe", "#6d28d9", 8)
for a, b, l in [("pending", "running", "claim"), ("running", "succeeded", "all steps ok"), ("running", "failed", "deterministic error"), ("running", "pending", "retry+backoff / wait"), ("running", "dead", "5 attempts"), ("dead", "pending", "admin requeue")]:
    pass
arrow(ax, (2.2, 1.55), (2.6, 1.55)); arrow(ax, (4.5, 1.7), (5.0, 2.3), "ok"); arrow(ax, (4.5, 1.55), (5.0, 1.55), "step error")
arrow(ax, (6.9, 1.55), (7.4, 1.55), "5x"); arrow(ax, (8.35, 1.2), (1.2, 1.2), "requeue (admin)")
arrow(ax, (1.25, 1.9), (1.25, 1.9))
ax.text(5, 3.0, "Automation execution states", ha="center", fontsize=11, weight="bold")
fig.savefig(OUT / "automation.png", dpi=170, bbox_inches="tight"); plt.close(fig)
print("diagrams written")
