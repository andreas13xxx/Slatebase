---
tags: [fortgeschritten, plugins, beispiel]
location: [52.5163, 13.3777]
---

# Beispiel-Karte (Leaflet)

Diese Notiz braucht das Leaflet-Plugin. Anleitung: [[Fortgeschritten/Plugins/Leaflet]]

## Einfache Karte

```leaflet
id: beispiel-berlin
lat: 52.5200
long: 13.4050
height: 350px
defaultZoom: 12
maxZoom: 18
```

## Marker mit Link

```leaflet
id: beispiel-marker
lat: 52.5163
long: 13.3777
height: 350px
defaultZoom: 13
maxZoom: 18
marker: default, 52.5163, 13.3777, [[Fortgeschritten/Plugins/Leaflet]], Brandenburger Tor
marker: default, 52.5186, 13.4081, , Fernsehturm
marker: default, 52.5096, 13.3759, , Potsdamer Platz
```

## Marker aus dem Frontmatter

```leaflet
id: beispiel-frontmatter
lat: 52.5163
long: 13.3777
height: 300px
defaultZoom: 14
maxZoom: 18
markerFile: [[Fortgeschritten/Plugins/Beispiele/Beispiel-Karte (Leaflet)]]
```

## Route aus GeoJSON

```leaflet
id: beispiel-geojson
lat: 52.5185
long: 13.3935
height: 400px
defaultZoom: 14
maxZoom: 18
geojson: [[Fortgeschritten/Plugins/Beispiele/Beispiel-Route.geojson]]
geojsonColor: "#e63946"
```

## Route aus GPX

```leaflet
id: beispiel-gpx
lat: 52.5125
long: 13.3630
height: 400px
defaultZoom: 15
maxZoom: 18
gpx: [[Fortgeschritten/Plugins/Beispiele/Beispiel-Route.gpx]]
gpxColor: "#7b2cbf"
gpxMarkers:
  start: default
  end: default
```
