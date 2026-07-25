import re

with open("/tmp/_document.js", "r") as f:
    content = f.read()

# The pattern: inserting script tag for custom.js after the custom.css stylesheet
# We need to find the custom.css stylesheet link and add our script after it
old = '"link",{rel:"stylesheet",href:"/api/config/custom.css"})'
new = '"link",{rel:"stylesheet",href:"/api/config/custom.css"}),(0,d.jsx)("script",{src:"/api/config/custom.js",defer:!0})'

if old in content:
    content = content.replace(old, new, 1)
    with open("/tmp/_document_patched.js", "w") as f:
        f.write(content)
    print("Patched successfully, new size:", len(content))
    # Verify
    if "custom.js" in content:
        print("custom.js reference found in patched file!")
    else:
        print("WARNING: custom.js NOT found in patched file")
else:
    print("Pattern not found in original file")
    # Show what we have around "custom"
    for m in re.finditer(r'.{0,40}custom.{0,40}', content):
        print("  Context:", m.group())