# Isocero es un sitio estático: todo el cálculo (BVH, grilla, red neuronal, render) corre en el
# navegador de quien lo usa. El contenedor solo entrega archivos con nginx.
FROM nginx:1.27-alpine

COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY . /usr/share/nginx/html
# El config ya está en su lugar; la carpeta deploy no tiene que quedar publicada.
RUN rm -rf /usr/share/nginx/html/deploy
