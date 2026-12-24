-- Bends every fighter's joints for crouching and sliding, on top of whatever animation is playing.
local RunService = game:GetService("RunService")
local rad = math.rad

local POSES = {
	crouch = { LeftHip = rad(78), RightHip = rad(38), LeftKnee = rad(-92), RightKnee = rad(-98), LeftAnkle = rad(14), RightAnkle = rad(30), Waist = rad(-14) },
	slide = { LeftHip = rad(88), RightHip = rad(56), LeftKnee = rad(-12), RightKnee = rad(-104), LeftAnkle = rad(-10), RightAnkle = rad(20), Root = rad(24), Waist = rad(-6) },
}
local JOINTS = { "Root", "Waist", "LeftHip", "RightHip", "LeftKnee", "RightKnee", "LeftAnkle", "RightAnkle" }

local rigs = setmetatable({}, { __mode = "k" })
local function rig(model: Model)
	local r = rigs[model]
	if not r then
		r = { joints = {}, angles = {} }
		for _, d in model:GetDescendants() do
			if d:IsA("Motor6D") and table.find(JOINTS, d.Name) then
				r.joints[d.Name], r.angles[d.Name] = d, 0
			end
		end
		rigs[model] = r
	end
	return r
end

return function(folder: Instance)
	RunService.Stepped:Connect(function(_, dt)
		local k = 1 - math.exp(-dt * 14)
		for _, model in folder:GetChildren() do
			local pose = POSES[model:GetAttribute("stance")]
			if pose or rigs[model] then
				local r = rig(model :: Model)
				for name, joint in r.joints do
					local a = r.angles[name] + ((if pose then pose[name] or 0 else 0) - r.angles[name]) * k
					r.angles[name] = a
					if math.abs(a) > 0.005 then
						-- keep a third of the walk cycle so crouched steps still read
						joint.Transform = (if pose then CFrame.identity:Lerp(joint.Transform, 0.35) else joint.Transform) * CFrame.Angles(a, 0, 0)
					end
				end
			end
		end
	end)
end
