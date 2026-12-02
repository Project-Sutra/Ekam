# Saar v12 Integration Checklist (4 Quick Hooks in `SaarApp.tsx`)

1. **Form Factor (`useFormFactor.ts`)**
   - Import `useFormFactor` and set `data-form-factor={formFactor}` on `.saar-shell`.
2. **Theme Patch (`saarTheme.patch.css`)**
   - Append `saarTheme.patch.css` to the bottom of `saar/src/app/saarTheme.css`.
   - Add the 18-dot `.saar-braun-matrix` inside `.saar-topbar` and wire the `.saar-lever-switch` (`data-pos="record" | "import"`).
3. **3-Sheet Folio (`FolioReader.tsx`)**
   - Replace the stacked Shruti/Smaran/Mannan output block with `<FolioReader ... />`.
4. **Audio Guard & Mindmap Export (`audioGuard.ts`, `mindmapExporter.ts`)**
   - Call `await validateAudioFile(file)` at the top of your audio import handler inside `try / catch / finally` and surface `check.reason` in the aperture if `!check.ok`.
   - Expose `exportFreeMindMm` (`.mm`), `exportOpml` (`.opml`), and `exportSutramandalJson` (`.sutramandal.json`) in your `Export ▾` dropdown.
