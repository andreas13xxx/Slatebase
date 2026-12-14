---
tags: [advanced, plugins, example]
location: [52.5163, 13.3777]
---

# Example Map (Leaflet)

This note needs the Leaflet plugin. Guide: [[Advanced/Plugins/Leaflet]]

## Simple map

```leaflet
id: example-berlin
lat: 52.5200
long: 13.4050
height: 350px
defaultZoom: 12
maxZoom: 18
```

## Markers with a link

```leaflet
id: example-markers
lat: 52.5163
long: 13.3777
height: 350px
defaultZoom: 13
maxZoom: 18
marker: default, 52.5163, 13.3777, [[Advanced/Plugins/Leaflet]], Brandenburg Gate
marker: default, 52.5186, 13.4081, , TV Tower
marker: default, 52.5096, 13.3759, , Potsdamer Platz
```

## Markers from the frontmatter

```leaflet
id: example-frontmatter
lat: 52.5163
long: 13.3777
height: 300px
defaultZoom: 14
maxZoom: 18
markerFile: [[Advanced/Plugins/Examples/Example-Map (Leaflet)]]
```

## Route from GeoJSON

```leaflet
id: example-geojson
lat: 52.5185
long: 13.3935
height: 400px
defaultZoom: 14
maxZoom: 18
geojson: [[Advanced/Plugins/Examples/Example-Route.geojson]]
geojsonColor: "#e63946"
```

## Route from GPX

```leaflet
id: example-gpx
lat: 52.5125
long: 13.3630
height: 400px
defaultZoom: 15
maxZoom: 18
gpx: [[Advanced/Plugins/Examples/Example-Route.gpx]]
gpxColor: "#7b2cbf"
gpxMarkers:
  start: default
  end: default
```
