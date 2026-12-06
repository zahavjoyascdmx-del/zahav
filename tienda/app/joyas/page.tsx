import type { Metadata } from "next";
import PaginaCatalogo from "@/components/PaginaCatalogo";

export const revalidate = 300;

export const metadata: Metadata = {
  title: "Todas las joyas",
  description: "Anillos de compromiso, argollas de matrimonio, aretes, collares y pulseras en oro, diamante natural y moissanita.",
  alternates: { canonical: "/joyas" },
};

export default function Joyas() {
  return <PaginaCatalogo cat={null} />;
}
