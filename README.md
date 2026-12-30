# LaTeX figure fixer

A free page that makes heavy LaTeX projects lighter: https://kirolosgendy.github.io/latex-figure-fixer/

1. Choose your project as a `.zip` file.
2. See which files are heavy, and tick what may shrink.
3. Download the lighter zip. File names and `.tex` files stay the same.

Your file stays on your device. Everything runs in your browser, and nothing is uploaded.

## What it changes

- **Pictures:** 8-bit RGB and RGBA PNG files wider than 1,500 pixels become 1,500 pixels wide. See-through pictures are left alone.
- **Plot data, only if you tick it:** sorted two-column `.dat`, `.csv` and `.txt` files keep up to 1,200 points, including the highs and lows. Tick only data for ordinary line plots.

## Limits

- JPG, PDF and EPS files are not changed yet.
- Without a set width in LaTeX, a picture can print up to about 2% larger or smaller.
- At most 200 MB zipped and 500 MB unpacked.
- Tested in Chromium only. The lighter zips from this page have not been timed with LaTeX yet.

Keep your original zip, and check your figures and plots afterwards.
