local hp, sh = Config.absorb(100, 50, 30)
assert(hp == 100 and sh == 20)
hp, sh = Config.absorb(100, 20, 50)
assert(hp == 70 and sh == 0)
hp, sh = Config.absorb(10, 0, 50)
assert(hp == 0 and sh == 0)
assert(Config.damage("ar", 1, 10, false) == 20)
assert(Config.damage("ar", 1, 400, false) == 10, "half damage at twice the range")
assert(Config.damage("ar", 5, 10, false) > 20 and Config.damage("ar", 1, 10, true) == 35)
local r = Config.START_RADIUS
for _, z in Config.ZONE do
	assert(z.radius < r)
	r = z.radius
end
assert(r == 0, "the zone must close fully so a match always ends")
print("rules ok")
