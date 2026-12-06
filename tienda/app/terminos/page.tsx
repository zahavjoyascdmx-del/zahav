import type { Metadata } from "next";
import Link from "next/link";
import { pesos, whatsappUrl } from "@/lib/formato";
import { config, NOMBRE } from "@/lib/sitio";

export const revalidate = 3600;
export const metadata: Metadata = {
  title: "Términos y condiciones",
  description: "Precios, pagos, envíos, cambios, devoluciones y garantía de las compras en la tienda en línea de ZAHAV Joyas.",
  alternates: { canonical: "/terminos" },
};

// Texto base para revisión del negocio: ajusta plazos y políticas a lo que realmente ofreces.
export default async function Terminos() {
  const cfg = await config();
  const wa = whatsappUrl(cfg.negocio?.whatsapp);
  return (
    <div className="contenedor pagina">
      <div className="texto-legal">
        <p className="rotulo">Información legal</p>
        <h1>Términos y condiciones</h1>
        <p>
          Estos términos aplican a las compras hechas en la tienda en línea de {NOMBRE}. Al hacer un pedido aceptas lo que se describe aquí. Si
          tienes dudas, escríbenos{wa ? " por WhatsApp" : ""} antes de comprar.
        </p>

        <h2>Precios</h2>
        <ul>
          <li>Todos los precios están en pesos mexicanos (MXN) y son el total a pagar por la pieza; el envío se suma cuando aplica.</li>
          <li>
            Nuestros precios son {cfg.descuento_pct}% más bajos que el precio de la misma pieza en nuestra tienda de Mercado Libre el día de tu
            compra, contando las promociones vigentes. Los precios se actualizan varias veces al día.
          </li>
          <li>El precio que pagas es el que aparece al confirmar tu pedido, aunque después cambie.</li>
        </ul>

        <h2>Pagos</h2>
        <ul>
          <li>
            Los pagos se procesan con Mercado Pago: tarjeta de crédito o débito, Apple Pay o saldo de Mercado Pago. {NOMBRE} nunca recibe ni
            guarda los datos de tu tarjeta.
          </li>
          <li>
            Tu pedido queda apartado unas horas mientras lo pagas. Si no se paga en ese tiempo se cancela solo y las piezas vuelven a estar
            disponibles.
          </li>
          <li>Te confirmamos el pago por correo electrónico.</li>
        </ul>

        <h2 id="envios">Envíos</h2>
        <ul>
          <li>Enviamos a todo México con paqueterías como Estafeta, FedEx, DHL, Paquetexpress o Redpack.</li>
          <li>
            El envío es gratis en compras desde {pesos(cfg.envio_gratis_desde)}. En compras menores cuesta {pesos(cfg.envio_costo)}.
          </li>
          <li>
            Las piezas con envío inmediato salen en {cfg.inmediata_dias} después de confirmado el pago. Las piezas sobre pedido tardan{" "}
            {cfg.sobre_pedido_dias}, y las que se fabrican a tu medida indican sus días de fabricación en cada pieza. A esto se suma el tiempo de
            la paquetería.
          </li>
          <li>Te mandamos por correo el número de guía para que sigas tu paquete.</li>
          <li>
            Revisa que tu dirección esté completa y correcta. Si la paquetería no puede entregar por un error en la dirección, el reenvío puede
            tener costo.
          </li>
        </ul>

        <h2 id="cambios">Cambios, devoluciones y cancelaciones</h2>
        <ul>
          <li>
            Puedes cancelar tu compra dentro de los 5 días hábiles siguientes a que recibas tu pedido. La pieza debe estar sin uso, en su empaque
            original y con sus certificados o etiquetas.
          </li>
          <li>
            Para cancelar o pedir un cambio de talla, escríbenos con tu número de pedido. Te indicamos cómo enviarnos la pieza; el costo del envío
            de regreso corre por tu cuenta, salvo que la pieza tenga un defecto o no sea la que pediste.
          </li>
          <li>Cuando recibimos y revisamos la pieza, te devolvemos tu dinero por el mismo medio de pago, a través de Mercado Pago.</li>
          <li>Si tu pedido llega dañado o incompleto, avísanos en cuanto lo recibas, con fotos del paquete y de la pieza.</li>
        </ul>

        <h2 id="garantia">Garantía</h2>
        <ul>
          <li>
            Cada pieza tiene la garantía que se indica en su página, contra defectos de fabricación. La garantía no cubre desgaste normal, golpes,
            pérdida de piedras por mal uso ni daños por químicos.
          </li>
          <li>Para hacer válida la garantía escríbenos con tu número de pedido y fotos de la pieza.</li>
        </ul>

        <h2>Cuentas</h2>
        <p>
          Puedes comprar sin cuenta. Si entras con tu correo, guardamos tus direcciones y tus pedidos para que compres más rápido. Lee nuestro{" "}
          <Link href="/aviso-de-privacidad" className="enlace">
            aviso de privacidad
          </Link>
          .
        </p>

        <h2>Contacto</h2>
        <p>
          {wa ? (
            <>
              Escríbenos por{" "}
              <a href={wa} className="enlace" target="_blank" rel="noopener noreferrer">
                WhatsApp
              </a>{" "}
              o responde a cualquiera de nuestros correos.
            </>
          ) : (
            "Responde a cualquiera de nuestros correos y te atendemos."
          )}
        </p>
      </div>
    </div>
  );
}
