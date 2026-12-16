import type { Metadata } from "next";
import { whatsappUrl } from "@/lib/formato";
import { config, NOMBRE } from "@/lib/sitio";

export const revalidate = 3600;
export const metadata: Metadata = {
  title: "Aviso de privacidad",
  description: "Cómo ZAHAV Joyas usa y protege los datos personales de sus clientes.",
  alternates: { canonical: "/aviso-de-privacidad" },
};

// Texto base para revisión del negocio: completa el nombre del responsable y su domicilio.
export default async function AvisoPrivacidad() {
  const cfg = await config();
  const wa = whatsappUrl(cfg.negocio?.whatsapp);
  return (
    <div className="contenedor pagina">
      <div className="texto-legal">
        <p className="rotulo">Información legal</p>
        <h1>Aviso de privacidad</h1>
        <p>
          {NOMBRE}
          {cfg.negocio?.ciudad ? `, con domicilio en ${cfg.negocio.ciudad}, México,` : ""} es responsable del uso y protección de tus datos
          personales, conforme a la Ley Federal de Protección de Datos Personales en Posesión de los Particulares.
        </p>

        <h2>Qué datos usamos</h2>
        <ul>
          <li>Nombre, correo electrónico y teléfono.</li>
          <li>Dirección de envío y, si la das, la de otra persona que recibe tu pedido.</li>
          <li>Las piezas que compras y el historial de tus pedidos.</li>
        </ul>
        <p>
          No recibimos ni guardamos los datos de tu tarjeta: el pago lo procesa Mercado Pago, que solo nos informa si el pago se aprobó, el medio
          de pago y el número de operación.
        </p>

        <h2>Para qué los usamos</h2>
        <ul>
          <li>Procesar tu compra, cobrarla, enviarla y darte seguimiento.</li>
          <li>Mandarte la confirmación de tu pedido, la guía de envío y avisos sobre tu compra.</li>
          <li>Guardar tus direcciones y pedidos en tu cuenta, si entras con tu correo.</li>
          <li>Atender cambios, devoluciones y garantías.</li>
          <li>Cumplir obligaciones fiscales y legales.</li>
        </ul>
        <p>
          Solo si lo aceptas en tu cuenta, también los usamos para mandarte promociones y novedades. Puedes dejar de recibirlas cuando quieras
          desde tu cuenta.
        </p>

        <h2>Con quién los compartimos</h2>
        <ul>
          <li>Mercado Pago, para procesar tu pago.</li>
          <li>La paquetería que entrega tu pedido (nombre, teléfono y dirección de envío).</li>
          <li>Los proveedores que nos dan el servicio de correo electrónico y de almacenamiento de datos.</li>
          <li>Autoridades, cuando la ley lo pida.</li>
        </ul>
        <p>No vendemos ni rentamos tus datos.</p>

        <h2>Tus derechos</h2>
        <p>
          Puedes pedirnos en cualquier momento acceder a tus datos, corregirlos, cancelarlos u oponerte a su uso, así como retirar tu
          consentimiento. Escríbenos{wa ? " por WhatsApp" : ""} o responde a cualquiera de nuestros correos indicando tu nombre, el correo con el
          que compraste y lo que necesitas; te respondemos en un máximo de 20 días hábiles. Tus direcciones y datos de contacto también los
          puedes corregir tú mismo desde tu cuenta.
        </p>

        <h2>Cookies</h2>
        <p>
          Usamos una sola cookie para mantener abierta tu sesión si entras con tu correo, y guardamos tu carrito en tu propio navegador. No
          usamos cookies de publicidad.
        </p>

        <h2>Cambios a este aviso</h2>
        <p>Si cambiamos este aviso lo publicaremos en esta misma página.</p>
      </div>
    </div>
  );
}
