# Notice and upstream credit

`dsh-memory-continuum` is an independent, clean-room plugin for DeepSeek
Harness 0.4. Its long-term-memory model and its compatibility with the
on-disk layout of legacy `dsh-memory-evolve` memory files were informed by:

- **dsh-memory-evolve** — https://github.com/csyangwen/dsh-memory-evolve
- Upstream license: MIT, Copyright (c) 2026 dsh-external

The legacy directory format compatibility includes the `§` entry delimiter,
`MEMORY.md` / `USER.md` / `projects/<id>/KEY.md` / `daily/*.md` layout, and
the 12-hex `sha1(cwd)` legacy project hash. The importer in this repository is
an independent implementation that only reads those files; it never writes to
the upstream directory.

The upstream MIT license text is reproduced below for attribution:

```text
MIT License

Copyright (c) 2026 dsh-external

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
