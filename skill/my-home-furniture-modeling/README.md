# 使用 MY HOME Furniture Modeling

将整个目录作为一个 Skill 加入支持 `SKILL.md` 的工作环境，也可把目录交给执行建模的助手并让它按 `SKILL.md` 工作。用户直接提交家具照片、宽深高和版本需求，在对话中验收。建模工具在执行环境中运行。

示例请求

> 用这两张同一件家具的照片建模。实测宽 80、深 35、高 92 cm。P1 为主参考，P2 确认背部。输出同机位对照、正侧背和可下载的 GLB 与 ZIP。遮挡部位标为待确认。

首次建模记录正面、照片视角和放置状态。修改时另附上一版 GLB 与锁定项目。在 `evidence-template.md` 中记录证据和验收结果，必要时先询问一项影响整体的关键尺寸。

技术校验

```sh
python3 scripts/check_glb.py path/to/model.glb
python3 scripts/check_glb.py --bounds path/to/model.glb
node scripts/check-my-home.cjs path/to/trusted/index.html path/to/model.glb
```

第一条用 Python 标准库。第二条额外需要 numpy 和 trimesh。Node 脚本要求 Node.js 18+，从受信任的 MY HOME 单页源码提取并运行现有导入检查，源码改版后兼容性需复查。脚本不启动浏览器、不更改源码。

标准资产包可直接拖入 V5.8.5 家具库。制作方式见 FURNITURE-ASSET-V1.md 和 SKILL.md。用 `scripts/pack-furniture.py --help` 查看构建参数。生产者运行打包工具，用户仅需浏览器。
