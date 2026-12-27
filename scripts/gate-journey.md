# Authentication gate probe

The authentication probes run against an already running scratch instance.

`npm run probe:gate -- <base-url>` checks protected operations and anonymous
exceptions. Start it on an empty store so it can check setup before provisioning.
The exceptions are the list in `public-operations.mjs` and the pages it asks for are
those in `page-addresses.mjs`. The unit suite holds both lists against the source,
so neither can fall behind. The image job runs the probe against the container image.
