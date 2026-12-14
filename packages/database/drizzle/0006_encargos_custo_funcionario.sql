CREATE TABLE "bases_encargo" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"regra_id" uuid NOT NULL,
	"grupo_id" uuid,
	"encargo_base_id" uuid,
	CONSTRAINT "bases_encargo_uma_origem" CHECK (num_nonnulls(grupo_id, encargo_base_id) = 1)
);
--> statement-breakpoint
CREATE TABLE "encargos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "principais_grupo" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"grupo_id" uuid NOT NULL,
	"campo_id" uuid NOT NULL,
	"ano_inicio" integer NOT NULL,
	"mes_inicio" integer NOT NULL,
	"revisao" bigint NOT NULL,
	"autor_id" text NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "principais_grupo_revisao_unique" UNIQUE("revisao"),
	CONSTRAINT "principais_grupo_vigencia_valida" CHECK (ano_inicio BETWEEN 2000 AND 2200 AND mes_inicio BETWEEN 1 AND 12)
);
--> statement-breakpoint
CREATE TABLE "regras_encargo" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"encargo_id" uuid NOT NULL,
	"nome" text NOT NULL,
	"percentual" numeric(12, 4) NOT NULL,
	"ano_inicio" integer NOT NULL,
	"mes_inicio" integer NOT NULL,
	"ativo" boolean NOT NULL,
	"revisao" bigint NOT NULL,
	"autor_id" text NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "regras_encargo_revisao_unique" UNIQUE("revisao"),
	CONSTRAINT "regras_encargo_percentual_valido" CHECK (percentual >= 0),
	CONSTRAINT "regras_encargo_vigencia_valida" CHECK (ano_inicio BETWEEN 2000 AND 2200 AND mes_inicio BETWEEN 1 AND 12)
);
--> statement-breakpoint
ALTER TABLE "bases_encargo" ADD CONSTRAINT "bases_encargo_regra_id_regras_encargo_id_fk" FOREIGN KEY ("regra_id") REFERENCES "public"."regras_encargo"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bases_encargo" ADD CONSTRAINT "bases_encargo_grupo_id_grupos_dinamicos_id_fk" FOREIGN KEY ("grupo_id") REFERENCES "public"."grupos_dinamicos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bases_encargo" ADD CONSTRAINT "bases_encargo_encargo_base_id_encargos_id_fk" FOREIGN KEY ("encargo_base_id") REFERENCES "public"."encargos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "principais_grupo" ADD CONSTRAINT "principais_grupo_grupo_id_grupos_dinamicos_id_fk" FOREIGN KEY ("grupo_id") REFERENCES "public"."grupos_dinamicos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "principais_grupo" ADD CONSTRAINT "principais_grupo_campo_id_campos_dinamicos_id_fk" FOREIGN KEY ("campo_id") REFERENCES "public"."campos_dinamicos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "regras_encargo" ADD CONSTRAINT "regras_encargo_encargo_id_encargos_id_fk" FOREIGN KEY ("encargo_id") REFERENCES "public"."encargos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bases_encargo_grupo_unico" ON "bases_encargo" USING btree ("regra_id","grupo_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bases_encargo_encargo_unico" ON "bases_encargo" USING btree ("regra_id","encargo_base_id");--> statement-breakpoint
CREATE INDEX "principais_grupo_vigencia_idx" ON "principais_grupo" USING btree ("grupo_id","ano_inicio","mes_inicio");--> statement-breakpoint
CREATE INDEX "regras_encargo_vigencia_idx" ON "regras_encargo" USING btree ("encargo_id","ano_inicio","mes_inicio");