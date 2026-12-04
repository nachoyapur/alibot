// promos_ajustes_platos.js: platos de sitio x20 que tienen que quedar en un precio fijo dentro de la promo propia.
// Armado el 9/10/2026 con los títulos del listado de la Central de promociones, según lo que pidió Tobias:
//   plato de sitio + portaservilleta x20 ................................ $17.499
//   plato de sitio + portaservilleta + posavaso x20 ..................... $19.999
//   plato de sitio + porta + posavaso + servilleta tissue x20 ........... $23.999
//   individual + posavaso + servilleta símil tela (1/8) x20 ............. $29.999
// No entran, por decisión de Tobias (9/10/2026): los 14 sets plato + porta + posavaso x20 de familia
// (lista $28.598,90, en la promo a $25.739). Bajarlos a $19.999 era una baja de 22%.
// Cada fila: [publicación, precio final que tiene que quedar, precio en la promo propia el 9/10, título].

export const PLATOS = {
  id: 'platos',
  lista: 'Platos de sitio x20, 9/10/2026',
  items: [
    ["MLA820178264", 17499, 17709.23, "Pack Platos De Sitio 20u + Portaservilletas 20u De Papel"],
    ["MLA925655171", 17499, 17709.23, "Platos De Sitio + Porta Servilletas Cubiertos 20u De Papel"],
    ["MLA886799205", 17499, 17709.23, "Manteles Individuales Vida Es Bella 20un Porta Servilleta"],
    ["MLA1107953524", 17499, 17709.23, "Navidad F Platos De Sitio + Porta Servilleta 20u De Papel"],
    ["MLA1214497961", 17499, 17709.23, "Plato De Sitio Navidad Celebracion X 20un + Porta Servilleta"],
    ["MLA885056240", 17499, 17709.23, "Plato De Sitio Thankful Life X 20un + Porta Servilleta"],
    ["MLA1121443718", 17499, 17709.23, "Pack Platos De Sitio + Portaservilleta X20un Eventos Fiesta"],
    ["MLA885053447", 17499, 18314.01, "Oferta Manteles Individuales + Portaservilleta 20un"],
    ["MLA886798617", 17499, 17939.22, "Platos De Sitio + Portaservilleta X20 Un Oferta"],
    ["MLA886024947", 17499, 18399.2, "Manteles Individuales 20un + Porta Servilletas Oferta"],
    ["MLA1123807199", 17499, 17709.23, "Platos De Sitio De Papel + Porta Servilletas Cubiertos X20"],
    ["MLA1141806529", 17499, 17939.22, "Oferta Platos De Sitio Papel Porta Servilletas X 20u"],
    ["MLA886798611", 17499, 17709.23, "Plato De Sitio + Portaservilleta X 20un"],
    ["MLA1283578042", 17499, 18900, "Plato De Sitio De Papel + Portaservilleta X20u Fiestas"],
    ["MLA1699402912", 17499, 18699.07, "Plato De Sitio + Porta Servilleta Mantel Individual Eventos"],
    ["MLA3566234820", 17499, 17709.23, "Plato De Sitio Cuadrado Sueños De Verano Portaservilleta 20u Color Redondo La Vida Es Bell"],
    ["MLA3566234822", 17499, 17709.23, "Plato De Sitio Cuadrado Sueños De Verano Portaservilleta 20u Color Redondo Flores De Ensue"],
    ["MLA1211417261", 17499, 17939.22, "Oferta Plato De Sitio Celebremos X 20un + Porta Servilleta"],
    ["MLA886799963", 17499, 17939.22, "Oferta Plato De Sitio Celebracion X 20un Porta Servilletas"],
    ["MLA1971277670", 17499, 17819.01, "Planeta Fiesta Plato Mantel Individual · Redondo | Flowerful | Pack | 20 | 33 Cm"],
    ["MLA1971251422", 17499, 17819.01, "Planeta Fiesta Plato Mantel Individual · Redondo | Spring Blossom | Pack | 20 | 33 Cm"],
    ["MLA1965884066", 17499, 17819.01, "Planeta Fiesta Plato Mantel Individual · Redondo | Florecer | Pack | 20 | 33 Cm"],
    ["MLA1968811238", 17499, 17819.01, "Planeta Fiesta Plato Mantel Individual · Redondo | Sueños De Verano | Pack | 20 | 33 Cm"],
    ["MLA1971355728", 17499, 17819.01, "Planeta Fiesta Plato Mantel Individual · Redondo | Boheme Bouquet | Pack | 20 | 33 Cm"],
    ["MLA1971316102", 17499, 17819.01, "Planeta Fiesta Plato Mantel Individual · Cuadrado | Flowerful | Pack | 20 | 33 Cm"],
    ["MLA1833427067", 17499, 17939.22, "Planeta Fiesta Pack 20 Platos Y Porta Servilletas Papel Ondas Pastel Amarillo Redondo"],
    ["MLA1833350901", 17499, 17939.22, "Plato De Papel Redondo Planeta Fiesta Funny Day Pack X 20 + Porta Servilletas"],
    ["MLA1965856652", 19999, 19919.16, "Set Plato De Sitio De Papel + Porta Cubierto + Posavasos 20u La Vida Es Bella"],
    ["MLA1134761331", 19999, 19919.16, "Set Plato De Sitio De Papel + Porta Cubierto + Posavasos 20u"],
    ["MLA2342911860", 19999, 19919.16, "Set Plato De Sitio De Papel + Porta Cubierto + Posavasos 20u Celebremos Juntos"],
    ["MLA1475779463", 19999, 19919.16, "Set De Plato De Sitio, Porta Y Posavaso Planeta Fiesta Con Diseño Cuadrille Rojo Y Blanco,"],
    ["MLA2387058538", 19999, 19919.16, "Set Plato De Sitio De Papel + Porta Cubierto + Posavasos 20u Simil Fibras Naturales"],
    ["MLA2011828114", 19999, 19919.16, "Set Plato De Sitio De Papel + Porta Cubierto + Posavaso 20 U Be Bright Gris"],
    ["MLA3559019024", 19999, 19919.16, "Set Plato De Sitio De Papel + Porta Cubierto + Posavaso 20 U Compartiendola Vida"],
    ["MLA1970291144", 19999, 19919.16, "Set Plato De Sitio De Papel + Porta Cubierto + Posavasos 20u Be Bright Aqua"],
    ["MLA1124572908", 19999, 19919.16, "Set Plato De Sitio De Papel + Porta Cubierto + Posavaso 20 U"],
    ["MLA1970267520", 19999, 19919.16, "Set Plato De Sitio De Papel + Porta Cubierto + Posavasos 20u Be Bright Negro Planeta Fiest"],
    ["MLA1565761961", 19999, 19919.16, "Set Plato De Sitio De Papel + Porta Cubierto + Posavasos 20u Royal Borde Simil Plata"],
    ["MLA3557546010", 19999, 19919.16, "Set Plato De Sitio De Papel + Porta Cubierto + Posavaso 20 U Euforia Primaveral"],
    ["MLA2388459530", 19999, 19919.16, "Set Plato De Sitio De Papel + Porta Cubierto + Posavasos 20u Be Bright"],
    ["MLA2600757178", 19999, 19919.16, "Set Plato De Sitio Porta Cubierto Posa Vaso Gratitud 20u Rapsodia Azul"],
    ["MLA1229490351", 19999, 19919.16, "Set X 20 Individuales Posavaso Portacubierto Merry Xmas Arpi"],
    ["MLA2161000365", 19999, 19919.16, "Set X 20 Individuales Posavaso Portacubierto Merry Xmas Arpi Celebremos Juntos Negro"],
    ["MLA1230906950", 19999, 21599.1, "Set X 20 Individuales Posavaso Portacubierto Celebremos"],
    ["MLA3495438956", 23999, 23999.2, "Plato De Sitio + Porta+ Posavaso + Servilleta Tissue 1/6 X20 Color Servilleta Blanca Yo So"],
    ["MLA1243682763", 23999, 23999.2, "Plato De Sitio + Porta+ Posavaso + Servilleta Tissue 1/6 X20"],
    ["MLA1279899300", 23999, 23999.2, "Set Individual + Posa Vaso + Servilletas Tissue 1/6 X20un"],
    ["MLA3220812720", 23999, 23999.2, "Set Individual + Posa Vaso + Servilletas Tissue 1/6 X20un Color Con Servilleta Blanca Be B"],
    ["MLA1130017524", 29999, 29699.1, "Mantel Individual + Posavaso + Servilleta Simil Tela X20"],
    ["MLA1971247800", 29999, 29699.1, "Manteles Individuales + Posavaso + Servilleta Simil Tela X20"],
  ],
};
