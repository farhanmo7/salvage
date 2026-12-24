-- Plays the sounds kept in ReplicatedStorage.Assets.Sounds; anything missing is skipped.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Debris = game:GetService("Debris")
local TweenService = game:GetService("TweenService")
local Sfx = {}

local assets = ReplicatedStorage:FindFirstChild("Assets")
local bank = assets and assets:FindFirstChild("Sounds")

local function start(name: string, volume: number, parent: Instance)
	local source = bank and bank:FindFirstChild(name) :: Sound?
	if not source then
		return
	end
	local s = source:Clone()
	s.Volume, s.PlaybackSpeed, s.Looped = volume, source.PlaybackSpeed * (0.95 + math.random() * 0.1), false
	s.Parent = parent
	s:Play()
	Debris:AddItem(s, 5)
	return s
end
function Sfx.play(name: string, volume: number)
	start(name, volume, workspace)
end
function Sfx.at(name: string, pos: Vector3, volume: number)
	local a = Instance.new("Attachment")
	a.Parent, a.WorldPosition = workspace.Terrain, pos
	Debris:AddItem(a, 5)
	local s = start(name, volume, a)
	if s then
		s.RollOffMode, s.RollOffMinDistance, s.RollOffMaxDistance = Enum.RollOffMode.InverseTapered, 25, 900
	end
end

local loops, current = {}, ""
local LEVEL = { menu = 0.35, plane = 0.45, wind = 0.5, ambience = 0.25 }
function Sfx.scene(name: string)
	if name == current then
		return
	end
	current = name
	for id, level in LEVEL do
		local source = bank and bank:FindFirstChild(id) :: Sound?
		if source and not loops[id] then
			local s = source:Clone()
			s.Looped, s.Volume, s.Parent = true, 0, workspace
			loops[id] = s
		end
		local s = loops[id]
		if s then
			if id == name and not s.IsPlaying then
				s:Play()
			end
			TweenService:Create(s, TweenInfo.new(1.2), { Volume = if id == name then level else 0 }):Play()
		end
	end
end

return Sfx
