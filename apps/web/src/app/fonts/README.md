# Fonts

The site's fonts, kept in the repo and loaded with `next/font/local`, so a
build never downloads them. `next/font/google` fetched them from Google on
every build that missed Vercel's cache, and a build failed whenever Google
did not answer.

Latin subset only, as `next/font/google` was asked for. From Fontsource 5.3.0
on npm; all are under the SIL Open Font License 1.1.

The app's own font, DM Sans (variable, 100 to 1000,
`@fontsource-variable/dm-sans`), is in `packages/platform/ui/src/fonts`,
where the web and the desktop app both load it from.

| File | Font | Weights | Package |
|---|---|---|---|
| `manrope-latin-wght.woff2` | Manrope (variable) | 200 to 800 | `@fontsource-variable/manrope` |
| `geist-latin-wght.woff2` | Geist (variable) | 100 to 900 | `@fontsource-variable/geist` |
| `fragment-mono-latin-400.woff2` | Fragment Mono | 400 | `@fontsource/fragment-mono` |
| `gabarito-latin-wght.woff2` | Gabarito (variable) | 400 to 900 | `@fontsource-variable/gabarito` 6.0.0, for the badges on `/boss` |
| `gabarito-latin-400.ttf`, `gabarito-latin-800.ttf` | Gabarito | 400, 800 | `@fontsource/gabarito` 6.0.0, unpacked from woff2: `next/og` draws the `/boss` pictures and reads no woff2 |
