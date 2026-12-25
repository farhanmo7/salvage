-- Builds the island once at server start and lists where loot can appear.
local MaterialService = game:GetService("MaterialService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Map = {}

export type Spot = { pos: Vector3, out: Vector3, chest: boolean } -- out = open ground nearby, where bots land

Map.spots = {} :: { Spot }
Map.places = {
	{ name = "Ashford", pos = Vector3.new(0, 0, 0) },
	{ name = "The Yard", pos = Vector3.new(560, 0, -480) },
	{ name = "Radio Hill", pos = Vector3.new(-540, 0, -500) },
	{ name = "Saltflats", pos = Vector3.new(-560, 0, 500) },
	{ name = "Dry Dock", pos = Vector3.new(560, 0, 540) },
}

local M = Enum.Material
local FLOOR = 12 -- storey height
local GROUND = 2 -- terrain snaps to 4-stud voxels, so flat ground filled to Y 0 really sits at Y 2
local rng = Random.new(1912)
local folder: Folder
local terrain = workspace.Terrain
local footprints: { { pos: Vector3, r: number } } = {}

local function part(parent: Instance, size: Vector3, cf: CFrame, color: Color3, mat: Enum.Material, class: string?): BasePart
	local p = Instance.new(class or "Part") :: BasePart
	p.Size, p.CFrame, p.Color, p.Material, p.Anchored = size, cf, color, mat, true
	if p:IsA("Part") then
		p.TopSurface, p.BottomSurface = Enum.SurfaceType.Smooth, Enum.SurfaceType.Smooth
	end
	p.Parent = parent
	return p
end

-- textured material if the asset library has it, plain material otherwise
local function skin(p: BasePart, variant: string, tint: Color3?)
	local v = MaterialService:FindFirstChild(variant) :: MaterialVariant?
	if v then
		p.Material, p.MaterialVariant, p.Color = v.BaseMaterial, variant, tint or Color3.fromRGB(214, 210, 202)
	end
	return p
end

local assets = ReplicatedStorage:FindFirstChild("Assets")
local function prop(name: string, cf: CFrame, parent: Instance?): Model?
	local source = assets and assets:FindFirstChild(name, true)
	if not source or not source:IsA("Model") then
		return nil
	end
	local m = source:Clone()
	m:PivotTo(cf)
	m.Parent = parent or folder
	return m
end

local rayParams = RaycastParams.new()
rayParams.FilterType = Enum.RaycastFilterType.Include
rayParams.FilterDescendantsInstances = { terrain }
local function groundY(x: number, z: number)
	local hit = workspace:Raycast(Vector3.new(x, 400, z), Vector3.new(0, -500, 0), rayParams)
	return if hit then hit.Position.Y else 0
end

local function spot(pos: Vector3, out: Vector3, chest: boolean?)
	table.insert(Map.spots, { pos = pos, out = out, chest = chest == true })
end

local function free(x: number, z: number, r: number)
	for _, f in footprints do
		if (Vector2.new(x, z) - Vector2.new(f.pos.X, f.pos.Z)).Magnitude < r + f.r then
			return false
		end
	end
	return true
end

local WALLS = {
	{ M.Brick, Color3.fromRGB(124, 82, 66), "BrickRed" },
	{ M.Brick, Color3.fromRGB(150, 128, 104), "BrickTan" },
	{ M.Plaster, Color3.fromRGB(196, 184, 162), "PlasterCream" },
	{ M.Plaster, Color3.fromRGB(158, 164, 156), "PlasterGrey" },
	{ M.Concrete, Color3.fromRGB(142, 138, 130), "ConcreteWorn" },
	{ M.WoodPlanks, Color3.fromRGB(116, 94, 72), "WoodSiding" },
}
local TRIM = Color3.fromRGB(76, 66, 56)
local FURNITURE = { "sofa", "bed", "shelf", "cabinet", "fridge", "desk" }
local AWNING = { Color3.fromRGB(104, 44, 36), Color3.fromRGB(52, 66, 58), Color3.fromRGB(150, 132, 100) }
local FLOORING = Color3.fromRGB(110, 86, 62)

-- One wall with real openings. cf is the wall's bottom centre, the wall runs along X and faces -Z.
local function wall(m: Model, cf: CFrame, len: number, look, door: boolean)
	local n = math.max(1, math.floor(len / 10))
	local cell, open = len / n, 5
	local doorAt = if door then math.ceil(n / 2) else 0
	local function brick(size: Vector3, at: CFrame)
		skin(part(m, size, cf * at, look[2], look[1]), look[3])
	end
	brick(Vector3.new(len, 3.5, 1), CFrame.new(0, FLOOR - 1.75, 0))
	-- moulding between storeys breaks up the flat face
	skin(part(m, Vector3.new(len + 0.7, 0.5, 0.5), cf * CFrame.new(0, FLOOR - 0.25, -0.7), TRIM, M.Concrete), "ConcreteWorn").CanCollide = false
	for i = 0, n do -- piers between openings
		local w = if i == 0 or i == n then (cell - open) / 2 else cell - open
		local x = -len / 2 + i * cell + (if i == 0 then w / 2 elseif i == n then -w / 2 else 0)
		brick(Vector3.new(w, FLOOR - 3.5, 1), CFrame.new(x, (FLOOR - 3.5) / 2, 0))
	end
	for i = 1, n do
		local x = -len / 2 + (i - 0.5) * cell
		if i == doorAt then
			part(m, Vector3.new(open + 1, 0.5, 1.5), cf * CFrame.new(x, FLOOR - 3.3, 0), TRIM, M.Wood)
		else
			brick(Vector3.new(open, 3.3, 1), CFrame.new(x, 1.65, 0))
			part(m, Vector3.new(open + 0.8, 0.35, 1.7), cf * CFrame.new(x, 3.4, 0), TRIM, M.Concrete)
			part(m, Vector3.new(open + 0.8, 0.4, 1.4), cf * CFrame.new(x, FLOOR - 3.4, 0), TRIM, M.Concrete)
			part(m, Vector3.new(0.2, FLOOR - 7, 0.2), cf * CFrame.new(x, 5.9, 0), TRIM, M.Metal).CanCollide = false
			for _, side in { -1, 1 } do -- frame
				part(m, Vector3.new(0.35, FLOOR - 7, 1.3), cf * CFrame.new(x + side * (open / 2 + 0.05), 5.95, 0), TRIM, M.Wood)
			end
			local roll = rng:NextNumber()
			if roll < 0.55 then -- glass you can shoot and climb through
				local glass = part(m, Vector3.new(open, FLOOR - 7.2, 0.1), cf * CFrame.new(x, 5.95, 0.1), Color3.fromRGB(150, 170, 176), M.Glass)
				glass.Transparency, glass.Reflectance, glass.CanCollide, glass.CanQuery, glass.CastShadow = 0.72, 0.12, false, false, false
			elseif roll < 0.68 then -- boarded up
				for b = -1, 1 do
					part(m, Vector3.new(open + 1.2, 0.9, 0.2), cf * CFrame.new(x, 6 + b * 1.6, -0.65) * CFrame.Angles(0, 0, rng:NextNumber(-0.12, 0.12)), FLOORING, M.WoodPlanks)
				end
			end
			if rng:NextNumber() < 0.12 then
				prop("acunit", cf * CFrame.new(x, 0.6, -1.6), m)
			end
		end
	end
end

-- A walk-in building: windows, stairs to every floor, loot inside. The door faces the building's -Z side.
local function building(x: number, z: number, yaw: number, w: number, d: number, floors: number, pitched: boolean)
	local base = CFrame.new(x, groundY(x, z), z) * CFrame.Angles(0, yaw, 0)
	local m = Instance.new("Model")
	m.Name = "Building"
	m:SetAttribute("x", x)
	m:SetAttribute("z", z)
	m:SetAttribute("yaw", yaw)
	m:SetAttribute("w", w)
	m:SetAttribute("d", d)
	table.insert(footprints, { pos = Vector3.new(x, 0, z), r = math.sqrt(w * w + d * d) / 2 })
	local look = WALLS[rng:NextInteger(1, #WALLS)]
	-- the slab goes deep so buildings on slopes don't float
	skin(part(m, Vector3.new(w, 6.5, d), base * CFrame.new(0, -2.75, 0), Color3.fromRGB(120, 114, 104), M.Concrete), "ConcreteWorn")
	local n = math.max(1, math.floor(w / 10))
	local doorX = -w / 2 + (math.ceil(n / 2) - 0.5) * (w / n)
	prop("door", base * CFrame.new(doorX - 2.3, 0.5, -d / 2 - 2.2) * CFrame.Angles(0, math.pi / 2, 0), m) -- standing open
	if rng:NextNumber() < 0.5 then -- awning over the door
		part(m, Vector3.new(8, 0.25, 3.6), base * CFrame.new(doorX, 9.9, -d / 2 - 1.8) * CFrame.Angles(-0.22, 0, 0), AWNING[rng:NextInteger(1, #AWNING)], M.Fabric)
	end
	-- corner piers and a drainpipe
	for _, sx in { -1, 1 } do
		for _, sz in { -1, 1 } do
			skin(part(m, Vector3.new(1.6, floors * FLOOR + 1, 1.6), base * CFrame.new(sx * (w / 2 - 0.5), floors * FLOOR / 2 + 0.5, sz * (d / 2 - 0.5)), TRIM, M.Concrete), "ConcreteWorn")
		end
	end
	local pipe = part(m, Vector3.new(floors * FLOOR, 0.5, 0.5), base * CFrame.new(w / 2 - 2, floors * FLOOR / 2, -d / 2 - 0.35) * CFrame.Angles(0, 0, math.pi / 2), TRIM, M.Metal)
	pipe.Shape, pipe.CanCollide = Enum.PartType.Cylinder, false
	part(m, Vector3.new(6, 0.25, 3), base * CFrame.new(if math.floor(w / 10) % 2 == 0 then -w / math.floor(w / 10) / 2 else 0, 0.12, -d / 2 - 1.5), TRIM, M.Concrete)

	for f = 0, floors - 1 do
		local y = 0.5 + f * FLOOR
		wall(m, base * CFrame.new(0, y, -d / 2 + 0.5), w, look, f == 0)
		wall(m, base * CFrame.new(0, y, d / 2 - 0.5) * CFrame.Angles(0, math.pi, 0), w, look, f == 0 and w >= 40)
		wall(m, base * CFrame.new(-w / 2 + 0.5, y, 0) * CFrame.Angles(0, math.pi / 2, 0), d - 2, look, false)
		wall(m, base * CFrame.new(w / 2 - 0.5, y, 0) * CFrame.Angles(0, -math.pi / 2, 0), d - 2, look, false)

		if f > 0 then
			-- floor with a stairwell hole; stairs swap sides each storey so the flights don't overlap
			local side = if f % 2 == 1 then -1 else 1
			local hx = side * (w / 2 - 3.5)
			skin(part(m, Vector3.new(w - 7, 1, d - 2), base * CFrame.new(-side * 2.5, y - 0.5, 0), FLOORING, M.WoodPlanks), "FloorWood")
			local ends = (d - 2 - 15) / 2
			for _, e in { -1, 1 } do
				skin(part(m, Vector3.new(5, 1, ends), base * CFrame.new(hx, y - 0.5, e * (7.5 + ends / 2)), FLOORING, M.WoodPlanks), "FloorWood")
			end
			-- a smooth hidden ramp to walk on, with steps drawn over it
			local ramp = part(m, Vector3.new(5, FLOOR, 15), base * CFrame.new(hx, y - FLOOR / 2, 0), FLOORING, M.Wood, "WedgePart")
			ramp.Transparency = 1
			for s = 1, 12 do
				local step = part(m, Vector3.new(5, 0.4, 1.4), base * CFrame.new(hx, y - FLOOR + s - 0.45, -7.5 + (s - 0.5) * 1.25), FLOORING, M.WoodPlanks)
				step.CanCollide, step.CanQuery = false, false
			end
		end

		local lamp = part(m, Vector3.new(3, 0.25, 0.8), base * CFrame.new(0, y + FLOOR - 1.3, 0), Color3.fromRGB(240, 226, 196), M.SmoothPlastic)
		local light = Instance.new("PointLight")
		light.Color, light.Range, light.Brightness, light.Parent = Color3.fromRGB(255, 226, 184), math.max(w, d) * 0.7, 0.9, lamp

		-- furniture and loot stay in the middle, clear of both stairwells
		local function inside()
			return base * CFrame.new(rng:NextNumber(-w / 2 + 8, w / 2 - 8), y, rng:NextNumber(-d / 2 + 4, d / 2 - 4))
		end
		local out = (base * CFrame.new(rng:NextNumber(-w / 3, w / 3), 0, -d / 2 - 8)).Position
		for _ = 1, 2 do
			spot(inside().Position + Vector3.new(0, 1.2, 0), out)
		end
		if rng:NextNumber() < 0.45 then
			spot((base * CFrame.new(0, y, d / 2 - 3)).Position, out, true)
		end
		local t = base * CFrame.new(rng:NextNumber(-w / 2 + 10, w / 2 - 10), y, rng:NextNumber(-d / 5, d / 5))
		if not prop("table", t, m) then
			part(m, Vector3.new(6, 0.3, 3), t * CFrame.new(0, 2.6, 0), FLOORING, M.Wood)
			for _, lx in { -2.6, 2.6 } do
				part(m, Vector3.new(0.3, 2.5, 2.6), t * CFrame.new(lx, 1.25, 0), TRIM, M.Wood)
			end
		end
		prop("chair", t * CFrame.new(0, 0, 3) * CFrame.Angles(0, rng:NextNumber(-0.6, 0.6), 0), m)
		-- larger pieces stand against the back wall, away from stairs and the door
		for _, fx in { -w / 2 + 11, w / 2 - 11 } do
			if fx * fx > 9 and rng:NextNumber() < 0.75 then
				prop(FURNITURE[rng:NextInteger(1, #FURNITURE)], base * CFrame.new(fx, y, d / 2 - 3), m)
			end
		end
	end

	local top = 0.5 + floors * FLOOR
	part(m, Vector3.new(w, 1, d), base * CFrame.new(0, top + 0.5, 0), Color3.fromRGB(96, 90, 82), M.Concrete)
	if pitched then
		local rise, half = 8, d / 2 + 1.5
		local roof = Color3.fromRGB(120, 72, 56)
		skin(part(m, Vector3.new(w + 2, rise, half), base * CFrame.new(0, top + 1 + rise / 2, -half / 2), roof, M.ClayRoofTiles, "WedgePart"), "RoofTile")
		skin(part(m, Vector3.new(w + 2, rise, half), base * CFrame.new(0, top + 1 + rise / 2, half / 2) * CFrame.Angles(0, math.pi, 0), roof, M.ClayRoofTiles, "WedgePart"), "RoofTile")
		part(m, Vector3.new(2.4, 7, 2.4), base * CFrame.new(w / 4, top + 7, d / 5), Color3.fromRGB(110, 74, 62), M.Brick)
	else
		for _, e in { -1, 1 } do
			part(m, Vector3.new(w + 0.6, 2.4, 0.8), base * CFrame.new(0, top + 2.2, e * (d / 2 - 0.1)), TRIM, M.Concrete)
			part(m, Vector3.new(0.8, 2.4, d - 1), base * CFrame.new(e * (w / 2 - 0.1), top + 2.2, 0), TRIM, M.Concrete)
		end
		local unit = base * CFrame.new(rng:NextNumber(-w / 4, w / 4), top + 2.5, rng:NextNumber(-d / 4, d / 4))
		part(m, Vector3.new(5, 3, 4), unit, Color3.fromRGB(150, 150, 146), M.Metal)
		part(m, Vector3.new(0.3, 2.6, 2.6), unit * CFrame.new(0, 1.6, 0) * CFrame.Angles(0, 0, math.pi / 2), TRIM, M.DiamondPlate).Shape = Enum.PartType.Cylinder
	end
	m.Parent = folder
end

local function road(a: Vector3, b: Vector3, width: number)
	local len = (b - a).Magnitude
	local cf = CFrame.lookAt((a + b) / 2, b) + Vector3.new(0, GROUND, 0)
	skin(part(folder, Vector3.new(width, 0.4, len), cf, Color3.fromRGB(62, 60, 58), M.Asphalt), "Asphalt", Color3.fromRGB(150, 148, 144)).Name = "Road"
	for i = 1, math.floor(len / 24) do
		local dash = part(folder, Vector3.new(0.5, 0.06, 9), cf * CFrame.new(0, 0.2, -len / 2 + i * 24 - 12), Color3.fromRGB(196, 186, 160), M.Asphalt)
		dash.CanCollide = false
	end
end

local CONTAINERS = { Color3.fromRGB(122, 60, 46), Color3.fromRGB(58, 84, 98), Color3.fromRGB(92, 100, 70), Color3.fromRGB(148, 116, 66) }
local function container(x: number, z: number, yaw: number, level: number)
	local cf = CFrame.new(x, groundY(x, z) + 5 + level * 9.6, z) * CFrame.Angles(0, yaw, 0)
	if level == 0 then
		table.insert(footprints, { pos = Vector3.new(x, 0, z), r = 13 })
	end
	if prop("container", cf * CFrame.new(0, -4.9, 0)) then
		return
	end
	local color = CONTAINERS[rng:NextInteger(1, #CONTAINERS)]
	part(folder, Vector3.new(9, 9.5, 24), cf, color, M.CorrodedMetal)
	for i = -5, 5 do
		part(folder, Vector3.new(9.4, 8.6, 0.6), cf * CFrame.new(0, 0, i * 2.1), color, M.CorrodedMetal)
	end
end

local function tree(x: number, z: number)
	if prop("tree" .. rng:NextInteger(1, 5), CFrame.new(x, groundY(x, z) - 0.4, z) * CFrame.Angles(0, rng:NextNumber(0, 6), 0)) then
		return
	end
	local y, h = groundY(x, z), rng:NextNumber(14, 24)
	local lean = CFrame.new(x, y, z) * CFrame.Angles(rng:NextNumber(-0.06, 0.06), rng:NextNumber(0, 6), rng:NextNumber(-0.06, 0.06))
	local trunk = part(folder, Vector3.new(h, 1.6, 1.6), lean * CFrame.new(0, h / 2 - 1, 0) * CFrame.Angles(0, 0, math.pi / 2), Color3.fromRGB(82, 64, 48), M.Wood)
	trunk.Shape = Enum.PartType.Cylinder
	for i = 1, 4 do
		local r = rng:NextNumber(7, 11) * (1.15 - i * 0.14)
		local leaf = part(folder, Vector3.new(r, r * 0.75, r), lean * CFrame.new(rng:NextNumber(-3, 3), h * (0.55 + i * 0.13), rng:NextNumber(-3, 3)), Color3.fromRGB(62 + rng:NextInteger(0, 22), 82 + rng:NextInteger(0, 18), 44), M.LeafyGrass)
		Instance.new("SpecialMesh", leaf).MeshType = Enum.MeshType.Sphere
		leaf.CanCollide, leaf.CanQuery = false, false
	end
end

local function rock(x: number, z: number)
	if prop("rock" .. rng:NextInteger(1, 4), CFrame.new(x, groundY(x, z) - 0.6, z) * CFrame.Angles(0, rng:NextNumber(0, 6), 0)) then
		return
	end
	local s = rng:NextNumber(4, 10)
	terrain:FillBall(Vector3.new(x, groundY(x, z), z), s, M.Rock)
end

local STREET = { "dumpster", "bench", "barrier", "crate", "pallet", "barrel", "sandbags" }
local function town(at: Vector3, rows: number, gap: number, minFloors: number, maxFloors: number)
	local half = (rows - 1) / 2
	local y = GROUND
	for ix = 0, rows - 1 do
		for iz = 0, rows - 1 do
			local x, z = at.X + (ix - half) * gap, at.Z + (iz - half) * gap
			-- raised pavement around every building, road level in between
			local walk = part(folder, Vector3.new(gap - 18, 0.8, gap - 18), CFrame.new(x, y + 0.05, z), Color3.fromRGB(132, 126, 116), M.Concrete)
			skin(walk, "ConcreteWorn")
			-- doors face the street running between the rows
			building(x, z, if iz % 2 == 0 then math.pi else 0, rng:NextInteger(3, 5) * 10, rng:NextInteger(3, 4) * 10, rng:NextInteger(minFloors, maxFloors), rng:NextNumber() < 0.35)
		end
	end
	for i = 0, rows - 2 do
		local s, len = (i - half + 0.5) * gap, rows * gap / 2
		road(at + Vector3.new(s, 0.02, -len), at + Vector3.new(s, 0.02, len), 16)
		road(at + Vector3.new(-len, 0.04, s), at + Vector3.new(len, 0.04, s), 16)
		for j = 0, rows - 1 do
			local along = (j - half) * gap
			prop("lamp", CFrame.new(at.X + s - 9.5, y + 0.4, at.Z + along + 12) * CFrame.Angles(0, -math.pi / 2, 0))
			if rng:NextNumber() < 0.6 then
				prop("car" .. rng:NextInteger(1, 4), CFrame.new(at.X + s + 5, y + 0.25, at.Z + along + rng:NextNumber(-14, 14)) * CFrame.Angles(0, rng:NextNumber(-0.08, 0.08), 0))
			end
			if rng:NextNumber() < 0.45 then
				prop("car" .. rng:NextInteger(1, 4), CFrame.new(at.X + along + rng:NextNumber(-14, 14), y + 0.25, at.Z + s - 5) * CFrame.Angles(0, math.pi / 2 + rng:NextNumber(-0.4, 0.4), 0))
			end
			local extra = STREET[rng:NextInteger(1, #STREET)]
			prop(extra, CFrame.new(at.X + s + 11, y + 0.45, at.Z + along + rng:NextNumber(-18, 18)) * CFrame.Angles(0, math.pi / 2, 0))
		end
	end
end

function Map.build()
	folder = Instance.new("Folder")
	folder.Name = "Map"
	folder.Parent = workspace

	-- island in the sea
	terrain:SetMaterialColor(M.Grass, Color3.fromRGB(86, 92, 54))
	terrain:SetMaterialColor(M.Sand, Color3.fromRGB(172, 154, 120))
	terrain:SetMaterialColor(M.Ground, Color3.fromRGB(104, 88, 68))
	terrain:SetMaterialColor(M.Rock, Color3.fromRGB(110, 104, 96))
	terrain.WaterColor, terrain.WaterTransparency, terrain.WaterWaveSize = Color3.fromRGB(44, 74, 78), 0.4, 0.2
	terrain:FillBlock(CFrame.new(0, -16, 0), Vector3.new(3200, 16, 3200), M.Water)
	terrain:FillCylinder(CFrame.new(0, -16, 0), 16, 1080, M.Sand)
	terrain:FillCylinder(CFrame.new(0, -8, 0), 16, 1030, M.Grass)
	task.wait()
	local places = Map.places
	local hill = places[3].pos
	for i = 1, 14 do
		terrain:FillCylinder(CFrame.new(hill + Vector3.new(0, i * 4 - 2, 0)), 4, 230 - i * 12, if i > 11 then M.Rock else M.Grass)
	end
	terrain:FillCylinder(CFrame.new(places[4].pos + Vector3.new(0, -2, 0)), 4, 210, M.Sand)
	terrain:FillCylinder(CFrame.new(places[5].pos + Vector3.new(0, -2, 0)), 4, 200, M.Concrete)
	terrain:FillCylinder(CFrame.new(places[2].pos + Vector3.new(0, -2, 0)), 4, 190, M.Ground)
	task.wait()

	for i = 2, #places do
		if i ~= 3 then
			road(places[1].pos, places[i].pos, 18)
		end
	end
	road(places[1].pos, hill * 0.62, 18)

	town(places[1].pos, 5, 84, 2, 4)
	task.wait()

	-- The Yard: warehouses and stacked containers
	local yard = places[2].pos
	for _, o in { { -80, -60 }, { 80, -60 }, { 0, 90 } } do
		building(yard.X + o[1], yard.Z + o[2], if o[2] < 0 then math.pi else 0, 70, 50, 1, false)
	end
	for i = 1, 16 do
		local x, z = yard.X - 120 + (i - 1) % 8 * 34, yard.Z + (if i <= 8 then 5 else 30)
		container(x, z, if i % 3 == 0 then 0.25 else 0, 0)
		if i % 2 == 0 then
			container(x, z, if i % 3 == 0 then 0.25 else 0, 1)
		end
		spot(Vector3.new(x + 9, groundY(x + 9, z) + 1.5, z), Vector3.new(x + 12, 0, z), i % 5 == 0)
	end

	-- Radio Hill: a mast on the summit with huts around it
	local peak = groundY(hill.X, hill.Z)
	for _, sx in { -1, 1 } do
		for _, sz in { -1, 1 } do
			local foot, head = hill + Vector3.new(sx * 9, peak - 2, sz * 9), hill + Vector3.new(sx * 1.5, peak + 110, sz * 1.5)
			part(folder, Vector3.new(1, 1, (head - foot).Magnitude), CFrame.lookAt((foot + head) / 2, head), Color3.fromRGB(150, 66, 52), M.Metal)
		end
	end
	for i = 1, 10 do
		local s = 19 - i * 1.5
		part(folder, Vector3.new(s, 0.6, s), CFrame.new(hill + Vector3.new(0, peak + i * 10, 0)), Color3.fromRGB(170, 164, 152), M.DiamondPlate)
	end
	for a = 0, 3 do
		local ang = a * math.pi / 2 + 0.6
		building(hill.X + math.cos(ang) * 40, hill.Z + math.sin(ang) * 40, 0, 30, 30, 1, true)
	end

	-- Saltflats: a loose village. Dry Dock: big sheds, containers and a gantry crane.
	town(places[4].pos, 3, 96, 1, 2)
	local dock = places[5].pos
	building(dock.X - 90, dock.Z, -math.pi / 2, 70, 50, 2, false)
	building(dock.X + 90, dock.Z, math.pi / 2, 70, 50, 2, false)
	for i = 1, 12 do
		local x, z = dock.X - 40 + (i - 1) % 4 * 27, dock.Z - 90 + math.floor((i - 1) / 4) * 90
		container(x, z, 0, 0)
		spot(Vector3.new(x + 9, GROUND + 1.5, z), Vector3.new(x + 12, 0, z), i % 5 == 0)
	end
	for _, sx in { -1, 1 } do
		for _, sz in { -1, 1 } do
			part(folder, Vector3.new(4, 70, 4), CFrame.new(dock + Vector3.new(sx * 50, 35, sz * 14 + 45)), Color3.fromRGB(166, 128, 60), M.Metal)
		end
	end
	part(folder, Vector3.new(150, 6, 10), CFrame.new(dock + Vector3.new(0, 72, 45)), Color3.fromRGB(166, 128, 60), M.Metal)
	task.wait()

	-- farmhouses, then trees and rocks, so there is cover everywhere between the main areas
	local farms = 0
	for _ = 1, 400 do
		local a, r = rng:NextNumber(0, 2 * math.pi), math.sqrt(rng:NextNumber()) * 940
		local x, z = math.cos(a) * r, math.sin(a) * r
		if farms < 16 and free(x, z, 60) and groundY(x, z) < GROUND + 1 then
			building(x, z, rng:NextInteger(0, 3) * math.pi / 2, 30, 30, rng:NextInteger(1, 2), true)
			farms += 1
		end
	end
	for i = 1, 420 do
		local a, r = rng:NextNumber(0, 2 * math.pi), math.sqrt(rng:NextNumber()) * 980
		local x, z = math.cos(a) * r, math.sin(a) * r
		if free(x, z, 12) and not workspace:Raycast(Vector3.new(x, 200, z), Vector3.new(0, GROUND - 199.9, 0)) then
			if i % 6 == 0 then
				rock(x, z)
			else
				tree(x, z)
				prop("bush" .. rng:NextInteger(1, 3), CFrame.new(x + rng:NextNumber(4, 9), groundY(x, z) - 0.2, z + rng:NextNumber(-6, 6)) * CFrame.Angles(0, rng:NextNumber(0, 6), 0))
			end
		end
		if i % 60 == 0 then
			task.wait()
		end
	end
end

return Map
