from diagrams import Diagram, Cluster, Edge
from diagrams.onprem.client import Client
from diagrams.onprem.vcs import Git, Github
from diagrams.onprem.ci import GithubActions
from diagrams.onprem.compute import Server
from diagrams.generic.storage import Storage
from diagrams.saas.cdn import Cloudflare

# Architecture of string.md, grounded in repo facts as of 2026-09-05:
# - index.html SPA is the whole app (URL-hash doc, E2E encrypt, Share, live collab)
# - GitHub Pages serves it (static.yml on push to main)
# - two optional backends sharing one API; the Cloudflare KV variant was never deployed
graph_attr = {
    "fontsize": "15",
    "bgcolor": "#ffffff",
    "pad": "0.5",
    "nodesep": "0.6",
    "ranksep": "0.9",
    "splines": "spline",
}

with Diagram(
    "string.md — architecture",
    filename="string-md-architecture",
    outformat="png",
    show=False,
    direction="TB",
    graph_attr=graph_attr,
):
    with Cluster("Users"):
        editor = Client("Editor browser — index.html SPA\nURL-hash doc · E2E encrypt · Share")
        reader = Client("Reader browser — shared URL\nLive collab (?room=)")
        editor - reader

    with Cluster("Source & deploy (main)", graph_attr={"bgcolor": "#f6f8fa", "color": "#30363d", "style": "rounded"}):
        repo = Git("git repository")
        action = GithubActions("static.yml\ndeploy on push")
        pages = Github("GitHub Pages")
        repo >> Edge(label="push main", color="navy") >> action >> Edge(color="navy") >> pages

    pages >> Edge(label="HTTPS · static site", color="blue") >> editor
    pages >> Edge(label="HTTPS · static site", color="blue") >> reader

    with Cluster("Optional backends — same API: GET/POST /file · GET /log · GET /health",
                 graph_attr={"bgcolor": "#fff8f0", "color": "#d29922", "style": "dashed"}):
        with Cluster("Local"):
            srv = Server("server.js\nNode + simple-git")
        with Cluster("Cloudflare (never deployed — KV id placeholder)"):
            worker = Cloudflare("worker.js\nCF Worker")
            kv = Storage("Workers KV\nfile:<path> · log:<path>")
            worker >> Edge(label="≤100 entries · 10MB cap", color="brown", style="dotted") >> kv

    editor >> Edge(label="optional HTTP API", color="purple") >> srv
    srv >> Edge(label="simple-git read/write · commit", color="purple") >> repo
    editor >> Edge(style="dashed", color="orange") >> worker
