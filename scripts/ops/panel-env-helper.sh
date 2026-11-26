#!/usr/bin/env bash
# Instala el unico ejecutable que el usuario de despliegue puede
# correr como root: escribe el entorno del panel desde stdin.
# Invocado desde .github/workflows/ops.yml: `$SSH 'bash -s' < scripts/ops/panel-env-helper.sh`.

echo IyEvYmluL3NoCnNldCAtZXUKREVTVElOTz0vZXRjL290cm9zL3BhbmVsLXB1YmxpcGFyYWRlbnRpc3Rhcy5lbnYKbWtkaXIgLXAgL2V0Yy9vdHJvcwp1bWFzayAwNzcKVE1QPSQobWt0ZW1wIC9ldGMvb3Ryb3MvLnBhbmVsLWVudi5YWFhYWFgpCmNhdCA+ICIkVE1QIgpncmVwIC1xICJeU1VQQUJBU0VfVVJMPS4iICIkVE1QIiB8fCB7IGVjaG8gZmFsdGEgU1VQQUJBU0VfVVJMOyBybSAtZiAiJFRNUCI7IGV4aXQgMTsgfQpjaG93biByb290OnJvb3QgIiRUTVAiOyBjaG1vZCA2MDAgIiRUTVAiClsgLWYgIiRERVNUSU5PIiBdICYmIGNwIC1hICIkREVTVElOTyIgIiRERVNUSU5PLmFudGVyaW9yIgptdiAiJFRNUCIgIiRERVNUSU5PIgplY2hvIGVudG9ybm8tZGVsLXBhbmVsLWluc3RhbGFkbwo= | base64 -d | sudo tee /usr/local/sbin/panel-env-install >/dev/null
                sudo chown root:root /usr/local/sbin/panel-env-install
                sudo chmod 755 /usr/local/sbin/panel-env-install
                echo "paneldeploy ALL=(root) NOPASSWD: /usr/local/sbin/panel-env-install" | sudo tee /etc/sudoers.d/panel-env >/dev/null
                sudo chmod 440 /etc/sudoers.d/panel-env
                sudo visudo -cf /etc/sudoers.d/panel-env >/dev/null
                echo helper-instalado
