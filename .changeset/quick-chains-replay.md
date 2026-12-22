---
"@apollo/client-react-streaming": patch
"@apollo/client-integration-nextjs": patch
---

`PreloadQuery`: make data that has already been received available synchronously in the browser. Previously, a Suspense boundary under `PreloadQuery` showed its fallback again when React discarded the server HTML during hydration, e.g. after a hydration mismatch.
