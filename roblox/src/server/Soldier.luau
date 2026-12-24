-- Fighter bodies: a plain R15 body dressed in military kit, so everyone looks like a soldier.
local Players = game:GetService("Players")
local Soldier = {}

local SKIN = { Color3.fromRGB(241, 206, 178), Color3.fromRGB(222, 178, 142), Color3.fromRGB(190, 140, 102), Color3.fromRGB(146, 100, 70), Color3.fromRGB(104, 70, 50), Color3.fromRGB(70, 48, 38) }
local CLOTH = { Color3.fromRGB(88, 86, 62), Color3.fromRGB(120, 104, 78), Color3.fromRGB(70, 72, 74), Color3.fromRGB(62, 74, 58), Color3.fromRGB(96, 74, 56), Color3.fromRGB(58, 66, 80), Color3.fromRGB(140, 128, 104) }
local GEAR = { Color3.fromRGB(48, 46, 40), Color3.fromRGB(74, 64, 48), Color3.fromRGB(38, 40, 42), Color3.fromRGB(66, 70, 52) }

local function gear(char: Model, to: BasePart, size: Vector3, cf: CFrame, color: Color3, mat: Enum.Material, round: boolean?)
	local p = Instance.new("Part")
	p.Name, p.Size, p.Color, p.Material = "Gear", size, color, mat
	p.CanCollide, p.CanQuery, p.CanTouch, p.Massless = false, false, false, true
	if round then
		Instance.new("SpecialMesh", p).MeshType = Enum.MeshType.Sphere
	end
	p.CFrame = to.CFrame * cf
	local w = Instance.new("WeldConstraint")
	w.Part0, w.Part1, w.Parent = to, p, p
	p.Parent = char
end

function Soldier.dress(char: Model, rng: Random)
	local colors = char:FindFirstChildOfClass("BodyColors")
	if colors then
		colors:Destroy()
	end
	local skin, cloth, kit = SKIN[rng:NextInteger(1, #SKIN)], CLOTH[rng:NextInteger(1, #CLOTH)], GEAR[rng:NextInteger(1, #GEAR)]
	for _, p in char:GetChildren() do
		if p:IsA("BasePart") and p.Name ~= "HumanoidRootPart" then
			local bare = p.Name == "Head" or p.Name:find("Hand") ~= nil
			p.Color = if bare then skin elseif p.Name:find("Foot") then Color3.fromRGB(44, 36, 30) else cloth
			p.Material = Enum.Material.SmoothPlastic -- Fabric's texture turns these colours almost black
		end
	end
	local head, torso = char:FindFirstChild("Head") :: BasePart?, char:FindFirstChild("UpperTorso") :: BasePart?
	if head then
		gear(char, head, Vector3.new(1.45, 1.05, 1.5), CFrame.new(0, 0.38, 0.04), kit, Enum.Material.SmoothPlastic, true)
	end
	if torso then
		local s = torso.Size
		gear(char, torso, Vector3.new(s.X * 0.98, s.Y * 0.8, s.Z + 0.4), CFrame.new(0, -0.05, 0), kit, Enum.Material.Fabric)
		for i = -1, 1 do
			gear(char, torso, Vector3.new(0.42, 0.55, 0.25), CFrame.new(i * 0.5, -0.4, -s.Z / 2 - 0.3), kit:Lerp(Color3.new(), 0.2), Enum.Material.Fabric)
		end
		gear(char, torso, Vector3.new(1.2, 1.2, 0.6), CFrame.new(0, 0.05, s.Z / 2 + 0.45), kit:Lerp(Color3.new(), 0.1), Enum.Material.Fabric)
	end
	local hum = char:FindFirstChildOfClass("Humanoid")
	if hum then
		hum.BreakJointsOnDeath, hum.MaxHealth, hum.Health = false, 100, 100
		hum.DisplayDistanceType, hum.HealthDisplayType = Enum.HumanoidDisplayDistanceType.None, Enum.HumanoidHealthDisplayType.AlwaysOff
	end
end

local template: Model?
function Soldier.bot(): Model
	if not template then
		template = Players:CreateHumanoidModelFromDescriptionAsync(Instance.new("HumanoidDescription"), Enum.HumanoidRigType.R15)
	end
	return (template :: Model):Clone()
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
