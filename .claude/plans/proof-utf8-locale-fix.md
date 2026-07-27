# Proof of work — UTF-8 locale fix

## What works now
When Harmony is launched as a packaged `.app` (Finder/Dock), it now seeds a UTF-8 `LANG`
into its process environment before spawning any child, so libc-based CLI tools (`claude`,
`git`, `gh`, …) get a UTF-8 locale and render real Nerd-Font glyphs instead of ASCII
placeholder boxes. On this Mac the system locale `AppleLocale=en_GB` is mapped to
`LANG=en_GB.UTF-8`; an already-set `LANG` (e.g. under `tauri dev`) is left untouched.

## How to see it
From the crate root `app/src-tauri/`:

- Run the pure-helper unit tests: `~/.cargo/bin/cargo test applelocale`
- Run the full suite: `~/.cargo/bin/cargo test`
- Confirm a clean build: `~/.cargo/bin/cargo clippy`
- Reproduce the runtime mechanism (from anywhere): `bash /Users/nathan/.harmony/proof/23/demo.sh`

The `demo.sh` script shows a child process's libc charmap flipping from `US-ASCII` (no
`LANG`, mimicking the minimal Finder-launch env) to `UTF-8` (with the seeded `LANG`), plus
the user-visible glyph symptom.

## Evidence

### Visual: before / after
![before-after.png](../../../../.harmony/proof/23/before-after.png)

`before-after.png` — the same child CLI with no `LANG` (charmap `US-ASCII`, glyphs collapse
to `\x{2714} \x{25b6} \x{2620}` escapes/boxes) vs. with `LANG=en_GB.UTF-8` (charmap `UTF-8`,
the identical bytes render as ✔ ▶ ☠). Every value on the card is copied from the real
command output below.

### Unit tests — `applelocale_to_lang` cases pass
```
$ ~/.cargo/bin/cargo test applelocale
running 1 test
test tests::applelocale_maps_region_to_utf8_lang ... ok

test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 20 filtered out; finished in 0.00s
```

The single test covers every acceptance case: `en_US → en_US.UTF-8`,
`en_GB@currency=GBP → en_GB.UTF-8`, `zh_Hans_CN → zh_Hans_CN.UTF-8`,
`en_US.ISO8859-1 → en_US.UTF-8` (charset replaced, not doubled),
`  en_US\n → en_US.UTF-8` (whitespace trimmed), `en → en_US.UTF-8`, and
`"" → en_US.UTF-8` (both region-less fallbacks).

### Full suite — nothing regressed
```
$ ~/.cargo/bin/cargo test
...
test result: ok. 21 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
   Doc-tests harmony_app_lib
test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
```

### Clean build — no dead-code warning on the macOS-gated helper
```
$ ~/.cargo/bin/cargo clippy      # after `touch src/lib.rs` to force re-analysis
    Checking harmony-app v0.1.0 (.../app/src-tauri)
    Finished `dev` profile [unoptimized + debuginfo] target(s) in 1.48s
```
Zero `warning:`/`error:` lines — the `#[cfg(target_os = "macos")]`-gated
`applelocale_to_lang` (and its test) are only compiled/referenced on macOS, so there is no
unused-code warning.

### Runtime mechanism — child locale flips from ASCII to UTF-8 (`demo-output.txt`)
```
$ bash /Users/nathan/.harmony/proof/23/demo.sh

1) This Mac's system locale (what the fix reads on macOS):
   $ defaults read -g AppleLocale
   -> en_GB

2) A child CLI's libc charmap WITHOUT any locale env
   (reproduces a Finder/Dock launch: minimal env, no LANG/LC_*):
   $ env -u LANG -u LC_ALL -u LC_CTYPE locale charmap
   -> US-ASCII

3) The same child with LANG=en_GB.UTF-8 (what the fix seeds from AppleLocale=en_GB):
   $ env -u LC_ALL -u LC_CTYPE LANG=en_GB.UTF-8 locale charmap
   -> UTF-8

4) User-visible symptom: a locale-aware tool printing Nerd-Font-style glyphs.
   No LANG (C/ASCII locale) -> glyphs collapse to escapes/boxes:
   -> \x{00e2}\x{009c}\x{0094} \x{00e2}\x{0096}\x{00b6} \x{00e2}\x{0098}\x{00a0}
   With LANG=en_GB.UTF-8 -> glyphs pass through as real UTF-8:
   -> â â¶ â   (raw UTF-8 bytes; see hexdump below)
```

The step-4 "after" line looks garbled only because the capturing pipe displayed the raw
UTF-8 bytes as Latin-1. A hexdump proves the bytes are correct UTF-8 — the same bytes a
UTF-8 terminal (the real app) renders as ✔ ▶ ☠:
```
$ env -u LC_ALL -u LC_CTYPE LANG=en_GB.UTF-8 perl -CO -e 'print "\x{2714} \x{25b6} \x{2620}\n"' | xxd
00000000: e29c 9420 e296 b620 e298 a00a            ... ... ....
        # e2 9c 94 = ✔   e2 96 b6 = ▶   e2 98 a0 = ☠

$ env -u LANG -u LC_ALL -u LC_CTYPE perl -Mopen=:locale -e 'print "\x{2714}\n"' | xxd
00000000: 5c78 7b32 3731 347d 0a                   \x{2714}.
        # under C locale the glyph is refused and printed as the literal escape \x{2714}
```

## Files in `/Users/nathan/.harmony/proof/23/`
- `before-after.png` — visual before/after proof card (real values)
- `demo.sh` — reproducible demonstration script
- `demo-output.txt` — verbatim output of `demo.sh`
- `card.html` — source for the screenshot
