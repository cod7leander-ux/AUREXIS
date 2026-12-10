extends Node3D
# Presentation layer for missile inventory and launcher formations.

const ROOT := "res://assets/generated/missiles"
const MAP_SCALE := 6.0
var quality: String = "high"
var missile_inventory: Array[Dictionary] = []
var launcher_inventory: Array[Dictionary] = []
var batches: Dictionary = {}
var loaded_assets: Dictionary = {}
var last_report: Dictionary = {}

func setup(missiles: Array[Dictionary] = [], launchers: Array[Dictionary] = [], tier: String = "high") -> void:
	missile_inventory = missiles.duplicate(true)
	launcher_inventory = launchers.duplicate(true)
	quality = _normalise_quality(tier)
	refresh()

func apply_quality(tier: String) -> void:
	var next := _normalise_quality(tier)
	if next == quality:
		return
	quality = next
	refresh()

func refresh() -> Dictionary:
	for node_value in batches.values():
		if node_value is Node and is_instance_valid(node_value):
			(node_value as Node).queue_free()
	batches.clear()
	var grouped: Dictionary = {}
	for item_value in launcher_inventory:
		if item_value is Dictionary:
			_append_group(grouped, "launcher", item_value)
	for item_value in missile_inventory:
		if item_value is Dictionary:
			_append_group(grouped, "missile", item_value)
	for key_value in grouped.keys():
		_build_batch(String(key_value), grouped[key_value])
	last_report = {"quality":quality,"missiles":missile_inventory.size(),"launchers":launcher_inventory.size(),"drawCalls":batches.size(),"assets":loaded_assets.size(),"lod":_lod()}
	return last_report

func _append_group(grouped: Dictionary, kind: String, item: Dictionary) -> void:
	var id := String(item.get("defId", item.get("id", "")))
	if id.is_empty(): return
	var key := "%s:%s" % [kind,id]
	if not grouped.has(key): grouped[key]=[]
	var entries: Array = grouped[key]
	entries.append(item); grouped[key]=entries

func _build_batch(key: String, entries: Array) -> void:
	var parts := key.split(":",false,1)
	if parts.size()!=2: return
	var mesh := _load_mesh(String(parts[0]),String(parts[1]),_lod())
	if mesh==null: return
	var multimesh:=MultiMesh.new(); multimesh.transform_format=MultiMesh.TRANSFORM_3D; multimesh.mesh=mesh; multimesh.instance_count=entries.size()
	for i in range(entries.size()):
		var entry: Dictionary=entries[i]
		var p:=Vector3(float(entry.get("lon",0.0))*MAP_SCALE,float(entry.get("altitude",4.0)),-float(entry.get("lat",0.0))*MAP_SCALE)
		multimesh.set_instance_transform(i,Transform3D(Basis(),p))
	var instance:=MultiMeshInstance3D.new(); instance.name=key.replace(":","_"); instance.multimesh=multimesh; add_child(instance); batches[key]=instance

func _load_mesh(kind:String,id:String,lod:int)->Mesh:
	var key:="%s:%s:%d"%[kind,id,lod]
	if loaded_assets.has(key): return loaded_assets[key] as Mesh
	var path:="%s/%s_%s_lod%d.glb"%[ROOT,kind,id,lod]
	if not ResourceLoader.exists(path): return null
	var packed:Variant=load(path)
	if not (packed is PackedScene): return null
	var root:Node=(packed as PackedScene).instantiate(); var mesh:=_find_mesh(root); root.free()
	if mesh!=null: loaded_assets[key]=mesh
	return mesh

func _find_mesh(node:Node)->Mesh:
	if node is MeshInstance3D: return (node as MeshInstance3D).mesh
	for child_value in node.get_children():
		if child_value is Node:
			var mesh:=_find_mesh(child_value as Node)
			if mesh!=null: return mesh
	return null

func _lod()->int:
	if quality=="low": return 2
	if quality=="medium": return 1
	return 0

func _normalise_quality(tier:String)->String:
	var value:=tier.to_lower(); return value if value in ["low","medium","high","ultra"] else "high"
