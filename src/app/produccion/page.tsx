'use client';
import {useEffect} from "react";
export default function Page(){useEffect(()=>{const tab=window.location.hash.slice(1).replace(/^produccion\/?/,"");window.location.replace("/#produccion"+(tab?"/"+encodeURIComponent(tab):""))},[]);return <a href="/#produccion">Abrir Producción en Trefil OS</a>}