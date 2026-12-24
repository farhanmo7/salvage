-- Fighter bodies: a player keeps their own avatar's head, everything below it is a random camo outfit.
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Soldier = {}

local assets = ReplicatedStorage:FindFirstChild("Assets")
local gearBox = assets and assets:FindFirstChild("Gear")
local SKIN = { Color3.fromRGB(241, 206, 178), Color3.fromRGB(222, 178, 142), Color3.fromRGB(190, 140, 102), Color3.fromRGB(146, 100, 70), Color3.fromRGB(104, 70, 50), Color3.fromRGB(70, 48, 38) }
-- MaterialVariant name, tint, matching gear colour
local CAMO = {
	{ "CamoWoodland", Color3.fromRGB(196, 196, 180), Color3.fromRGB(74, 76, 52) },
	{ "CamoDesert", Color3.fromRGB(214, 204, 184), Color3.fromRGB(128, 108, 78) },
	{ "CamoUrban", Color3.fromRGB(196, 198, 200), Color3.fromRGB(66, 68, 72) },
	{ "CamoMulti", Color3.fromRGB(204, 200, 184), Color3.fromRGB(98, 88, 64) },
	{ "CamoDark", Color3.fromRGB(180, 182, 178), Color3.fromRGB(42, 44, 42) },
	{ "CamoWinter", Color3.fromRGB(226, 228, 230), Color3.fromRGB(150, 152, 150) },
}

local function wear(char: Model, name: string, to: string, cf: CFrame, tint: Color3?)
	local limb, source = char:FindFirstChild(to) :: BasePart?, gearBox and gearBox:FindFirstChild(name) :: Model?
	if not limb or not source then
		return
	end
	local m = source:Clone()
	m:PivotTo(limb.CFrame * cf)
	for _, p in m:GetDescendants() do
		if p:IsA("BasePart") then
			p.Anchored, p.CanCollide, p.CanQuery, p.CanTouch, p.Massless = false, false, false, false, true
			if tint and p:IsA("Part") then
				p.Color = tint
			end
			local w = Instance.new("WeldConstraint")
			w.Part0, w.Part1, w.Parent = limb, p, p
		end
	end
	m.Name = "Gear"
	m.Parent = char
end

local function dress(char: Model, rng: Random, bot: boolean)
	local camo = CAMO[rng:NextInteger(1, #CAMO)]
	for _, c in char:GetChildren() do
		if c:IsA("Shirt") or c:IsA("Pants") or c:IsA("ShirtGraphic") or c:IsA("BodyColors") then
			c:Destroy()
		elseif c:IsA("Accessory") then
			local h = c:FindFirstChild("Handle") :: BasePart?
			if h then
				h.CanQuery = false -- big hats and hair must not catch bullets
			end
		elseif c:IsA("BasePart") and c.Name ~= "HumanoidRootPart" and c.Name ~= "Head" then
			local dark = c.Name:find("Hand") or c.Name:find("Foot") -- gloves and boots
			c.Color = if dark then Color3.fromRGB(38, 34, 30) else camo[2]
			c.Material = if dark then Enum.Material.Leather else Enum.Material.Fabric
			c.MaterialVariant = if dark then "" else camo[1]
		end
	end
	wear(char, "Vest" .. rng:NextInteger(1, 3), "UpperTorso", CFrame.identity, camo[3])
	if rng:NextNumber() < 0.6 then
		wear(char, "Pack" .. rng:NextInteger(1, 2), "UpperTorso", CFrame.new(0, 0, 0.95), camo[3])
	end
	wear(char, "Belt1", "LowerTorso", CFrame.identity, camo[3])
	for _, side in { "Left", "Right" } do
		wear(char, "KneePads1", side .. "LowerLeg", CFrame.new(0, 0.35, -0.45), camo[3])
	end
	if bot then
		local head = char:FindFirstChild("Head") :: BasePart
		head.Color = SKIN[rng:NextInteger(1, #SKIN)]
		wear(char, "Helmet" .. rng:NextInteger(1, 2), "Head", CFrame.new(0, 0.3, 0), camo[3])
	end
	local hum = char:FindFirstChildOfClass("Humanoid") :: Humanoid
	hum.BreakJointsOnDeath, hum.MaxHealth, hum.Health = false, 100, 100
	hum.DisplayDistanceType, hum.HealthDisplayType = Enum.HumanoidDisplayDistanceType.None, Enum.HumanoidHealthDisplayType.AlwaysOff
end

-- only head, face, hair and hats are taken from the avatar; body shape is the same for everyone so hitboxes are fair
local function headOnly(player: Player): HumanoidDescription
	local d = Instance.new("HumanoidDescription")
	local ok, own = pcall(Players.GetHumanoidDescriptionFromUserIdAsync, Players, math.max(player.UserId, 1))
	if ok and own then
		d.Head, d.Face, d.HeadColor = own.Head, own.Face, own.HeadColor
		d.HairAccessory, d.HatAccessory, d.FaceAccessory = own.HairAccessory, own.HatAccessory, own.FaceAccessory
	end
	return d
end

function Soldier.spawn(player: Player, rng: Random)
	player:LoadCharacterWithHumanoidDescriptionAsync(headOnly(player))
	local char = player.Character :: Model
	char:WaitForChild("UpperTorso", 10)
	dress(char, rng, false)
end

local template: Model?
function Soldier.bot(rng: Random): Model
	if not template then
		template = Players:CreateHumanoidModelFromDescriptionAsync(Instance.new("HumanoidDescription"), Enum.HumanoidRigType.R15)
	end
	local m = (template :: Model):Clone()
	dress(m, rng, true)
	return m
end

-- swaps the joints for loose ones so a body falls naturally
function Soldier.ragdoll(char: Model)
	local hum = char:FindFirstChildOfClass("Humanoid")
	if hum then
		hum.PlatformStand = true
	end
	for _, j in char:GetDescendants() do
		if j:IsA("Motor6D") and j.Part0 and j.Part1 then
			local a0, a1 = Instance.new("Attachment"), Instance.new("Attachment")
			a0.CFrame, a1.CFrame = j.C0, j.C1
			a0.Parent, a1.Parent = j.Part0, j.Part1
			local s = Instance.new("BallSocketConstraint")
			s.Attachment0, s.Attachment1, s.LimitsEnabled, s.UpperAngle = a0, a1, true, 50
			s.Parent = j.Part0
			j.Part1.CanCollide = j.Part1.Name ~= "HumanoidRootPart"
			j.Enabled = false
		end
	end
end

return Soldier
