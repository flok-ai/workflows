# Foreman Step

First step of every run. Registers the run with platform-services. Details: [scripts/README.md](../../scripts/README.md#foreman).

## Image

`FROM` the pinned Node image, running as uid 1000:

```
foreman/
├── Dockerfile
└── workflow-template.yaml   # not in the image: workflows call it through templateRef

scripts/foreman.ts, foreman-config.ts,        → /opt/flok/
  foreman-issue-context.ts, github-context.ts,
  tldr.ts, platform-request-error.ts
```

The template runs `node /opt/flok/foreman.ts`.
