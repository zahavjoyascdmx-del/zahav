import type { Config } from "@/lib/catalogo";
import { pesos } from "@/lib/formato";

export function preguntas(cfg: Config): { p: string; r: string }[] {
  return [
    {
      p: "¿Por qué aquí es más barato que en Mercado Libre?",
      r: `Son las mismas piezas de nuestra tienda en Mercado Libre. Al comprar directo con nosotros nos ahorramos parte de las comisiones y te lo regresamos: siempre pagas ${cfg.descuento_pct}% menos que el precio de hoy en Mercado Libre, contando sus promociones.`,
    },
    {
      p: "¿Es seguro pagar aquí?",
      r: "Sí. El cobro lo hace Mercado Pago: puedes pagar con tarjeta de crédito o débito, Apple Pay o tu saldo de Mercado Pago. Nosotros nunca vemos ni guardamos los datos de tu tarjeta.",
    },
    {
      p: "¿Puedo pagar a meses?",
      r: "Sí, con tarjeta de crédito. Mercado Pago te muestra los meses disponibles para tu tarjeta y su costo antes de que confirmes el pago.",
    },
    {
      p: "¿Cuánto tarda en llegar mi pedido?",
      r: `Las piezas con envío inmediato salen en ${cfg.inmediata_dias}. Las piezas sobre pedido tardan ${cfg.sobre_pedido_dias} y las que se fabrican a tu medida indican sus días de fabricación. Te mandamos por correo la guía para que sigas tu paquete.`,
    },
    {
      p: "¿Cuánto cuesta el envío?",
      r: `Es gratis en compras desde ${pesos(cfg.envio_gratis_desde)}. En compras menores cuesta ${pesos(cfg.envio_costo)} a cualquier parte de México.`,
    },
    {
      p: "¿Cómo sé mi talla de anillo?",
      r: "Mide por dentro un anillo que te quede bien y compáralo con la tabla de tallas que aparece en cada anillo. Si tienes dudas, escríbenos por WhatsApp y te ayudamos.",
    },
    {
      p: "¿Necesito crear una cuenta para comprar?",
      r: "No, puedes comprar como invitado. Si entras con tu correo guardamos tus direcciones para tu siguiente compra y puedes ver todos tus pedidos.",
    },
  ];
}

export default function Preguntas({ cfg }: { cfg: Config }) {
  return (
    <div className="preguntas">
      {preguntas(cfg).map((x) => (
        <details key={x.p}>
          <summary>{x.p}</summary>
          <p>{x.r}</p>
        </details>
      ))}
    </div>
  );
}
