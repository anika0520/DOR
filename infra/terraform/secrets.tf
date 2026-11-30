resource "random_password" "secret_key" {
  length  = 64
  special = false
}

resource "aws_secretsmanager_secret" "secret_key" {
  name                    = "${local.name}/SECRET_KEY"
  recovery_window_in_days = 7
}

resource "aws_secretsmanager_secret_version" "secret_key" {
  secret_id     = aws_secretsmanager_secret.secret_key.id
  secret_string = random_password.secret_key.result
}

resource "aws_secretsmanager_secret" "database_url" {
  name                    = "${local.name}/DATABASE_URL"
  recovery_window_in_days = 7
}

resource "aws_secretsmanager_secret_version" "database_url" {
  secret_id     = aws_secretsmanager_secret.database_url.id
  secret_string = "postgresql+psycopg2://dor:${random_password.db.result}@${aws_db_instance.main.address}:5432/dor"
}

locals {
  app_secret_names = nonsensitive(toset(keys(var.app_secrets)))
}

resource "aws_secretsmanager_secret" "app" {
  for_each                = local.app_secret_names
  name                    = "${local.name}/${each.key}"
  recovery_window_in_days = 7
}

resource "aws_secretsmanager_secret_version" "app" {
  for_each      = local.app_secret_names
  secret_id     = aws_secretsmanager_secret.app[each.key].id
  secret_string = var.app_secrets[each.key]
}

locals {
  # name/valueFrom pairs injected into the api and worker containers
  container_secrets = concat(
    [
      { name = "SECRET_KEY", valueFrom = aws_secretsmanager_secret.secret_key.arn },
      { name = "DATABASE_URL", valueFrom = aws_secretsmanager_secret.database_url.arn },
    ],
    [for k in sort(tolist(local.app_secret_names)) : { name = k, valueFrom = aws_secretsmanager_secret.app[k].arn }],
  )
}
