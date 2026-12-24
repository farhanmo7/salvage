-- Builds gun and healing item models from parts. The gun points along -Z; "Body" is the primary part.
local Config = require(script.Parent.Config)
local Guns = {}

local METAL, POLY = Color3.fromRGB(42, 43, 45), Color3.fromRGB(60, 56, 48)

local function add(model: Model, name: string, size: Vector3, cf: CFrame, color: Color3, mat: Enum.Material, shape: Enum.PartType?)
	local p = Instance.new("Part")
	p.Name, p.Size, p.Color, p.Material = name, size, color, mat
	p.Shape = shape or Enum.PartType.Block
	p.CanCollide, p.CanQuery, p.CanTouch, p.Massless = false, false, false, true
	local body = model.PrimaryPart
	if body then
		p.CFrame = body.CFrame * cf
		local w = Instance.new("WeldConstraint")
		w.Part0, w.Part1, w.Parent = body, p, p
	else
		p.CFrame = cf
	end
	p.Parent = model
	return p
end

local LONG = CFrame.Angles(0, math.rad(90), 0) -- cylinders run along X, barrels along Z

-- body length, barrel length, stock, magazine height, scope
local SHAPES = {
	pistol = { body = 0.9, barrel = 0.25, stock = false, mag = 0, scope = false },
	cannon = { body = 1.1, barrel = 0.5, stock = false, mag = 0, scope = false },
	smg = { body = 1.3, barrel = 0.5, stock = false, mag = 0.8, scope = false },
	viper = { body = 1.4, barrel = 0.7, stock = true, mag = 0.9, scope = false },
	ar = { body = 1.7, barrel = 1.2, stock = true, mag = 0.7, scope = false },
	vanguard = { body = 1.8, barrel = 1.3, stock = true, mag = 0.7, scope = true },
	pump = { body = 1.4, barrel = 1.8, stock = true, mag = 0, scope = false },
	tactical = { body = 1.6, barrel = 1.5, stock = true, mag = 0.5, scope = false },
	sniper = { body = 1.8, barrel = 2.4, stock = true, mag = 0.4, scope = true },
	heavy = { body = 2.1, barrel = 2.8, stock = true, mag = 0.6, scope = true },
}

function Guns.weapon(id: string, tier: number): Model
	local assets = script.Parent.Parent:FindFirstChild("Assets")
	local real = assets and assets:FindFirstChild("Guns") and assets.Guns:FindFirstChild(id)
	if real then
		return real:Clone()
	end
	local s = SHAPES[id]
	local m = Instance.new("Model")
	m.Name = id
	local body = add(m, "Body", Vector3.new(0.24, 0.32, s.body), CFrame.identity, METAL, Enum.Material.Metal)
	m.PrimaryPart = body
	local front = -s.body / 2
	add(m, "Barrel", Vector3.new(s.barrel, 0.12, 0.12), CFrame.new(0, 0.05, front - s.barrel / 2) * LONG, METAL, Enum.Material.DiamondPlate, Enum.PartType.Cylinder)
	add(m, "Muzzle", Vector3.new(0.2, 0.17, 0.17), CFrame.new(0, 0.05, front - s.barrel) * LONG, Color3.fromRGB(25, 25, 26), Enum.Material.Metal, Enum.PartType.Cylinder)
	add(m, "Grip", Vector3.new(0.18, 0.5, 0.26), CFrame.new(0, -0.35, s.body * 0.25) * CFrame.Angles(math.rad(-15), 0, 0), POLY, Enum.Material.SmoothPlastic)
	add(m, "Rail", Vector3.new(0.12, 0.06, s.body * 0.9), CFrame.new(0, 0.19, 0), Color3.fromRGB(28, 28, 30), Enum.Material.Metal)
	-- the rarity shows as a thin stripe rather than a coloured gun
	add(m, "Stripe", Vector3.new(0.26, 0.04, s.body * 0.4), CFrame.new(0, 0.06, s.body * 0.2), Config.TIERS[tier].color, Enum.Material.SmoothPlastic)
	if s.barrel > 1 then
		add(m, "Handguard", Vector3.new(0.22, 0.24, s.barrel * 0.55), CFrame.new(0, 0, front - s.barrel * 0.28), POLY, Enum.Material.SmoothPlastic)
	end
	if s.stock then
		add(m, "Tube", Vector3.new(0.14, 0.14, 0.5), CFrame.new(0, 0, s.body / 2 + 0.25), METAL, Enum.Material.Metal)
		add(m, "Stock", Vector3.new(0.18, 0.46, 0.4), CFrame.new(0, -0.08, s.body / 2 + 0.6), POLY, Enum.Material.SmoothPlastic)
	end
	if s.mag > 0 then
		add(m, "Mag", Vector3.new(0.16, s.mag, 0.3), CFrame.new(0, -0.1 - s.mag / 2, -s.body * 0.12) * CFrame.Angles(math.rad(10), 0, 0), METAL, Enum.Material.Metal)
	end
	if s.scope then
		add(m, "Scope", Vector3.new(0.9, 0.2, 0.2), CFrame.new(0, 0.34, 0) * LONG, Color3.fromRGB(24, 24, 26), Enum.Material.Metal, Enum.PartType.Cylinder)
		add(m, "Lens", Vector3.new(0.04, 0.17, 0.17), CFrame.new(0, 0.34, -0.45) * LONG, Color3.fromRGB(90, 130, 160), Enum.Material.Glass, Enum.PartType.Cylinder)
	end
	return m
end

function Guns.heal(id: string): Model
	local h = Config.HEALS[id]
	local m = Instance.new("Model")
	m.Name = id
	if h.sh > 0 then
		m.PrimaryPart = add(m, "Body", Vector3.new(0.9, 0.5, 0.5), CFrame.identity, Color3.fromRGB(86, 140, 180), Enum.Material.Glass, Enum.PartType.Cylinder)
		for _, x in { -0.45, 0.45 } do
			add(m, "Cap", Vector3.new(0.14, 0.56, 0.56), CFrame.new(x, 0, 0), METAL, Enum.Material.Metal, Enum.PartType.Cylinder)
		end
	else
		m.PrimaryPart = add(m, "Body", Vector3.new(1, 0.45, 0.7), CFrame.identity, Color3.fromRGB(196, 186, 164), Enum.Material.Fabric)
		add(m, "Strap", Vector3.new(0.16, 0.47, 0.72), CFrame.new(-0.25, 0, 0), Color3.fromRGB(104, 78, 52), Enum.Material.Fabric)
	end
	return m
end

function Guns.build(item): Model
	return if item.kind == "weapon" then Guns.weapon(item.id, item.tier) else Guns.heal(item.id)
end

return Guns
