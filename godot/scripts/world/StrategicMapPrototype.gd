extends Node3D

func bootstrap_from_existing_data() -> void:
	var data := AurexisDataBridge.load_all()
	_build_country_markers(data.get("countries", []), data.get("cities", []))

func _build_country_markers(countries: Variant, cities: Variant) -> void:
	var city_list: Array = []
	if cities is Array:
		city_list = cities
	elif cities is Dictionary and cities.has("items"):
		city_list = cities.items
	var limit := min(220, city_list.size())
	for i in range(limit):
		var city: Dictionary = city_list[i]
		var lat := float(city.get("lat", 0.0))
		var lon := float(city.get("lon", 0.0))
		var marker := MeshInstance3D.new()
		marker.name = "City_%s" % String(city.get("id", str(i))).replace(".", "_")
		var mesh := SphereMesh.new()
		mesh.radius = 3.0 + clamp(float(city.get("population", 1000000)) / 5000000.0, 0.0, 7.0)
		mesh.height = mesh.radius * 2.0
		marker.mesh = mesh
		marker.position = Vector3(lon * 6.0, 3.0, -lat * 6.0)
		var mat := StandardMaterial3D.new()
		mat.albedo_color = Color(0.95, 0.72, 0.28)
		mat.emission_enabled = true
		mat.emission = Color(0.32, 0.18, 0.02)
		mat.roughness = 0.62
		marker.material_override = mat
		add_child(marker)
