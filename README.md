# LaTeX figure fixer

A free page that makes heavy LaTeX projects lighter: https://kirolosgendy.github.io/latex-figure-fixer/

1. Choose your project as a `.zip` file.
2. See which files are heavy, and tick what may shrink.
3. Download the lighter zip. File names and `.tex` files stay the same.

Your file stays on your device. Everything runs in your browser, and nothing is uploaded.

## Does it help?

One made-up test project, with 12 line plots of 9,000 points each and 3 large PNG pictures.
Timed with pdflatex (TeX Live 2023), 3 runs each, not on Overleaf:

| Version | Compile time |
|---|---|
| Original | 24 to 39 s |
| Pictures only (what is ticked at the start) | 22 to 29 s |
| Pictures and plot data | about 3 s |

The plot data caused almost all of the wait. Shrinking the pictures alone did not solve it, so
tick the plot data too if it belongs to ordinary line plots. This was one test project; yours will differ.
For comparison, [Overleaf's free plan](https://docs.overleaf.com/getting-started/free-and-premium-plans/plan-limits)
stops after 10 seconds (checked 30 December 2026).

## What it changes

- **Pictures:** 8-bit RGB and RGBA PNG files wider than 1,500 pixels become 1,500 pixels wide. See-through pictures are left alone.
- **Plot data, only if you tick it:** sorted two-column `.dat`, `.csv` and `.txt` files keep up to 1,200 points, including the highs and lows. Tick only data for ordinary line plots.

## Limits

- JPG, PDF and EPS files are not changed yet.
- Without a set width in LaTeX, a picture can print up to about 2% larger or smaller.
- At most 200 MB zipped and 500 MB unpacked.
- Tested in Chromium only. Not timed on Overleaf itself.

Keep your original zip, and check your figures and plots afterwards.

Not affiliated with Overleaf.
