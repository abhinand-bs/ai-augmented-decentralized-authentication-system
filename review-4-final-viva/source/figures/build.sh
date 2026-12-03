#!/bin/sh
# usage: sh build.sh name  -> name.pdf, ../../diagrams/name.png (300 dpi), ../../diagrams/name.svg
n=$1
pdflatex -interaction=nonstopmode -halt-on-error $n.tex > $n.buildlog 2>&1 || { grep -A5 '^!' $n.buildlog | head -20; exit 1; }
pdftoppm -png -r 300 -singlefile $n.pdf ../../diagrams/$n
pdftocairo -svg $n.pdf ../../diagrams/$n.svg
grep -i 'overfull\|warning' $n.log | grep -v 'Font\|pdfTeX warning' | head -5
echo built $n
