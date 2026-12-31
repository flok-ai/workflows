# Run-reporter Step

The workflow's `onExit` handler. Reports the run outcome to platform-services after every run. Details: [scripts/README.md](../../scripts/README.md#run-reporter).

## Image

`FROM` the pinned Node image, running as uid 1000:

```
run-reporter/
├── Dockerfile
└── workflow-template.yaml   # not in the image: workflows call it through templateRef

scripts/run-reporter.ts, github-context.ts,   → /opt/flok/
  tldr.ts, platform-request-error.ts
```

The template runs `node /opt/flok/run-reporter.ts`.
