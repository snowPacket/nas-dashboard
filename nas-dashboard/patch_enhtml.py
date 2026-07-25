#!/usr/bin/env python3
with open("/tmp/en.html", "r") as f:
    content = f.read()

# Insert custom.js script after custom.css stylesheet, before _next/static CSS
old = 'custom.css"/> <!-- --><link rel="stylesheet" href="/_next/static'
new = 'custom.css"/> <!-- --><script src="/api/config/custom.js" defer></script><link rel="stylesheet" href="/_next/static'

if old in content:
    content = content.replace(old, new, 1)
    with open("/tmp/en_patched.html", "w") as f:
        f.write(content)
    print("Patched successfully, new size:", len(content))
    print("custom.js refs:", content.count("custom.js"))
else:
    print("Pattern not found!")
    idx = content.find('custom.css"/>')
    if idx >= 0:
        print("Context at custom.css/>:", repr(content[idx-30:idx+180]))