#!/bin/sh
# Checks the rules without Studio. Needs the luau command line tool.
cd "$(dirname "$0")/.." || exit 1
t=$(mktemp -d)
{ echo 'local Color3 = { fromRGB = function() return {} end }'; sed '$d' shared/Config.luau; cat test/rules.luau; } > "$t/rules.luau"
"${LUAU:-luau}" "$t/rules.luau"
