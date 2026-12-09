from sqlalchemy import BigInteger, Boolean, Integer, Text, column, table


# Query definitions only; Alembic migrations own the database schema.
account = table(
    "account",
    column("id", Integer),
    column("login", Text),
    column("password_hash", Text),
    column("created_at", BigInteger),
)
session = table(
    "session",
    column("token_hash", Text),
    column("account_id", Integer),
    column("created_at", BigInteger),
    column("expires_at", BigInteger),
)
pre_session = table(
    "pre_session",
    column("token_hash", Text),
    column("expires_at", BigInteger),
)
login_failure = table(
    "login_failure",
    column("id", Integer),
    column("source_hash", Text),
    column("login_hash", Text),
    column("created_at", BigInteger),
)
entry = table(
    "entry",
    column("id", Text),
    column("occurred_at", BigInteger),
    column("glucose", Integer),
    column("bolus", Integer),
    column("reason", Text),
    column("comment", Text),
    column("created_at", BigInteger),
    column("updated_at", BigInteger),
    column("revision", Integer),
    column("deleted_at", BigInteger),
)
operation_receipt = table(
    "operation_receipt",
    column("operation_id", Text),
    column("action", Text),
    column("request_hash", Text),
    column("result_id", Text),
    column("revision", Integer),
    column("completed_at", BigInteger),
)
basal_schedule = table(
    "basal_schedule",
    column("id", Text),
    column("starts_at", BigInteger),
    column("created_at", BigInteger),
)
basal_interval = table(
    "basal_interval",
    column("schedule_id", Text),
    column("minute", Integer),
    column("rate", Integer),
)
temporary_basal = table(
    "temporary_basal",
    column("id", Text),
    column("starts_at", BigInteger),
    column("ends_at", BigInteger),
    column("duration_minutes", Integer),
    column("percent", Integer),
    column("created_at", BigInteger),
    column("updated_at", BigInteger),
    column("revision", BigInteger),
    column("deleted_at", BigInteger),
)

product = table(
    "product", column("id", Text), column("name", Text), column("unit", Text),
    column("photo", Text),
    column("protein", Integer), column("fat", Integer), column("carbohydrate", Integer),
    column("calories", Integer), column("revision", BigInteger),
    column("created_at", BigInteger), column("updated_at", BigInteger),
)
product_portion = table(
    "product_portion", column("product_id", Text), column("id", Text), column("position", Integer),
    column("name", Text), column("quantity", Integer),
)

meal = table(
    "meal", column("id", Text), column("occurred_at", BigInteger),
    column("meal_type", Text),
    column("revision", BigInteger), column("created_at", BigInteger),
    column("updated_at", BigInteger), column("deleted_at", BigInteger),
)
meal_line = table(
    "meal_line", column("meal_id", Text), column("id", Text), column("position", Integer),
    column("kind", Text), column("name", Text), column("unit", Text),
    column("quantity", Integer), column("basis_quantity", Integer),
    column("protein", Integer), column("fat", Integer), column("carbohydrate", Integer),
    column("calories", Integer), column("product_id", Text), column("product_revision", BigInteger),
    column("portion_id", Text), column("portion_name", Text), column("portion_quantity", Integer),
)

water = table(
    "water", column("id", Text), column("volume_ml", Integer), column("occurred_at", BigInteger),
    column("revision", BigInteger), column("created_at", BigInteger),
    column("updated_at", BigInteger), column("deleted_at", BigInteger),
)
water_settings = table(
    "water_settings", column("id", Text), column("volumes_ml", Text), column("revision", BigInteger),
)

habit = table(
    "habit", column("id", Text), column("name", Text), column("kind", Text),
    column("unit", Text), column("description", Text), column("created_at", BigInteger), column("revision", BigInteger),
)

habit_transition = table(
    "habit_transition", column("habit_id", Text), column("effective_day", Text),
    column("status", Text), column("revision", BigInteger), column("created_at", BigInteger),
)

habit_mark = table(
    "habit_mark", column("id", Text), column("habit_id", Text), column("day", Text),
    column("status", Text), column("revision", BigInteger), column("updated_at", BigInteger), column("cleared", Boolean),
)

habit_quantity = table(
    "habit_quantity", column("id", Text), column("habit_id", Text), column("day", Text),
    column("amount", Integer), column("unit", Text), column("created_at", BigInteger), column("revision", BigInteger), column("deleted_at", BigInteger),
)

book = table(
    "book", column("id", Text), column("title", Text), column("author", Text),
    column("total_pages", Integer), column("status", Text), column("created_at", BigInteger), column("revision", BigInteger),
)

reading_entry = table(
    "reading_entry", column("id", Text), column("book_id", Text), column("day", Text),
    column("pages", Integer), column("created_at", BigInteger), column("revision", BigInteger),
    column("deleted_at", BigInteger),
)

reading_skip = table(
    "reading_skip", column("day", Text), column("id", Text), column("active", Boolean),
    column("revision", BigInteger), column("updated_at", BigInteger),
)


exercise = table(
    "exercise", column("id", Text), column("name", Text), column("kind", Text),
    column("created_at", BigInteger), column("revision", BigInteger),
)

walk_mark = table(
    "walk_mark", column("day", Text), column("id", Text), column("walked", Boolean),
    column("revision", BigInteger), column("updated_at", BigInteger),
)


routine = table(
    "routine", column("id", Text), column("name", Text),
    column("created_at", BigInteger), column("revision", BigInteger),
)

routine_item = table(
    "routine_item", column("routine_id", Text), column("position", Integer),
    column("exercise_id", Text), column("planned_count", Integer),
)


routine_completion = table(
    "routine_completion",
    column("id", Text), column("routine_id", Text), column("day", Text),
    column("minutes", Integer), column("habit_id", Text), column("snapshot", Text), column("created_at", BigInteger),
    column("cancelled_at", BigInteger), column("revision", Integer),
)
